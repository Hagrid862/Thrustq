import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  PULL_LINES_TYPE,
  parsePullResponse,
  pullLinesReader,
  pullResponseSchema,
} from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { FirstSyncGate } from './first-sync-gate.js';
import { PullService } from './pull.service.js';

// First syncs over HTTP when every place is taken (#616): the gate's own rules are in `first-sync-gate.spec.ts`.
describe.runIf(hasTestDatabase)('POST /api/sync/pull: first syncs at once', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let userId: string;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      FIRST_SYNC_CONCURRENCY: '1',
      FIRST_SYNC_WAIT_SECONDS: '0',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    workspaceId = (await createWorkspace(database.db)).id;
    userId = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
  });

  afterAll(async () => {
    await app?.close();
  });

  const pull = (cursor: string | null) =>
    request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId, cursor, held: { teams: [], projects: [] } });

  it('answers a first sync compressed, and frees the place once it is sent', async () => {
    for (let round = 0; round < 3; round++) {
      const response = await pull(null).set('accept-encoding', 'gzip').expect(200);
      expect(response.headers['content-encoding']).toBe('gzip');
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(pullResponseSchema.parse(response.body)).toMatchObject({ type: 'changes' });
    }
    const plain = await pull(null).set('accept-encoding', 'identity').expect(200);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(pullResponseSchema.parse(plain.body)).toMatchObject({ type: 'changes' });
  });

  it('answers 503 with Retry-After while the places are taken, and still answers other pulls', async () => {
    const { body } = await pull(null).expect(200);
    const taken = await app.get(FirstSyncGate).enter('someone else', new AbortController().signal);
    try {
      const busy = await pull(null).expect(503);
      expect(busy.headers['retry-after']).toBe('5');
      expect(apiErrorSchema.parse(busy.body).code).toBe('service_unavailable');
      await pull((body as { cursor: string }).cursor).expect(200);
    } finally {
      taken.done();
    }
    await pull(null).expect(200);
  });

  it('sends the same answer a change a line to a client that asks for it', async () => {
    const whole = await pull(null).set('accept', 'application/json').expect(200);
    const lines = await pull(null)
      .set('accept', `${PULL_LINES_TYPE}, application/json`)
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => done(null, text));
      })
      .expect(200);
    expect(lines.headers['content-type']).toBe(`${PULL_LINES_TYPE}; charset=utf-8`);
    const reader = pullLinesReader();
    for (const line of (lines.body as string).trimEnd().split('\n')) reader.line(line);
    expect(reader.response()).toEqual(parsePullResponse(whole.body));
  });

  it('cuts the connection, and frees the place, when reading fails after the answer has started', async () => {
    const internals = app.get(PullService) as unknown as { snapshotBatches: () => AsyncGenerator<never[]> };
    vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* () {
      // A turn of the event loop, as a read of the database takes: the status goes out before the failure.
      await new Promise((resolve) => setTimeout(resolve, 20));
      yield [];
      throw new Error('the database went away');
    });
    // No status to read: the answer never ended.
    await expect(pull(null).then()).rejects.toThrow();
    await pull(null).expect(200);
  });

  it('frees the place when the pull fails', async () => {
    const stranger = (await createWorkspaceMember(database.db, {})).userId;
    for (let round = 0; round < 2; round++) await pull(null).set(TEST_USER_HEADER, stranger).expect(404);
    await pull(null).expect(200);
  });
});
