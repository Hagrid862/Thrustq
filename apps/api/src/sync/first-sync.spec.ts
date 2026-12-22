import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, pullResponseSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { FirstSyncGate } from './first-sync-gate.js';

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
    expect(Number(plain.headers['content-length'])).toBe(Buffer.byteLength(plain.text));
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

  it('frees the place when the pull fails', async () => {
    const stranger = (await createWorkspaceMember(database.db, {})).userId;
    for (let round = 0; round < 2; round++) await pull(null).set(TEST_USER_HEADER, stranger).expect(404);
    await pull(null).expect(200);
  });
});
