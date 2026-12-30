import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, SYNC_PROTOCOL_VERSION } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { clientMutationResult, issue } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';

/** The person a client says it syncs for (sync-protocol.md, "Every request"). */
const USER_HEADER = 'x-thrustq-user';

const CLIENT = '0193f000-0000-7000-8000-00000000c001';

describe.runIf(hasTestDatabase)('a sync request for one person under the session of another', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());

  const call = (path: 'push' | 'pull', session: string, expected: string | null, body: object) => {
    const sent = request(app.getHttpServer()).post(`/api/sync/${path}`).set(TEST_USER_HEADER, session);
    if (expected !== null) sent.set(USER_HEADER, expected);
    return sent.send(body);
  };

  const pushBody = (workspaceId: string, title: string) => ({
    protocol_version: SYNC_PROTOCOL_VERSION,
    workspace_id: workspaceId,
    client_id: CLIENT,
    mutations: [
      {
        mutation_id: '0193f000-0000-7000-8000-00000000a001',
        name: 'issue.set_title',
        args: { issue_id: fixture.public.issue.id, title },
      },
    ],
  });

  const pullBody = (workspaceId: string) => ({
    protocol_version: SYNC_PROTOCOL_VERSION,
    workspace_id: workspaceId,
    cursor: null,
    held: { teams: [], projects: [] },
  });

  const people = () => ({
    expected: fixture.viewers.owner.actor.userId,
    session: fixture.viewers.projectMember.actor.userId,
  });

  it('answers 401 to a push and runs nothing', async () => {
    const { expected, session } = people();
    const response = await call('push', session, expected, pushBody(fixture.workspace.id, 'Written as someone else'));

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).code).toBe('unauthorized');
    const stored = await database.db
      .select()
      .from(clientMutationResult)
      .where(eq(clientMutationResult.clientId, CLIENT));
    expect(stored).toEqual([]);
    const [row] = await database.db
      .select({ title: issue.title })
      .from(issue)
      .where(eq(issue.id, fixture.public.issue.id));
    expect(row?.title).not.toBe('Written as someone else');
  });

  it('answers 401 to a pull and sends no row', async () => {
    const { expected, session } = people();
    const response = await call('pull', session, expected, pullBody(fixture.workspace.id));

    expect(response.status).toBe(401);
    expect(response.body).not.toHaveProperty('changes');
  });

  // A `404` would make the client delete its copy of that workspace, queue included.
  it('answers 401, not 404, when the session is not a member of the workspace', async () => {
    const { expected, session } = people();
    const elsewhere = '0193f000-0000-7000-8000-00000000d001';
    await call('pull', session, expected, pullBody(elsewhere)).expect(401);
    await call('push', session, expected, pushBody(elsewhere, 'x')).expect(401);
  });

  it('serves the person named, and a client that names nobody', async () => {
    const { session } = people();
    await call('pull', session, session, pullBody(fixture.workspace.id)).expect(200);
    await call('pull', session, null, pullBody(fixture.workspace.id)).expect(200);
  });
});
