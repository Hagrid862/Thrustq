import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, createApiTokenResultSchema } from '@thrustq/shared';
import { eq, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { SessionService } from '../auth/session.service.js';
import { SessionCookie } from '../auth/session-cookie.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { transaction } from '../database/database.js';
import { rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { ActorResolver, SessionActorResolver } from './actor-resolver.js';
import { PERSON_REQUEST_LIMIT_NAME } from './person-limiter.js';

const APP = 'https://thrustq.example.test';

/** The counters are fixed one-minute windows: start a test that counts to the limit early in one. */
async function startOfWindow(): Promise<void> {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 15_000) await new Promise((resolve) => setTimeout(resolve, left + 100));
}

describe.runIf(hasTestDatabase)('the per-person request limit', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let sessions: SessionService;
  let cookieName: string;

  /** `limit` undefined: the default (600), as production runs it. */
  const start = async (limit?: number) => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: APP,
      ...(limit === undefined ? {} : { PERSON_REQUEST_LIMIT: String(limit) }),
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      // The app exactly as it runs: the cookie and API tokens, no test header.
      .overrideProvider(ActorResolver)
      .useClass(SessionActorResolver)
      .compile();
    const created = configureApp(module.createNestApplication({ logger: false }));
    await created.init();
    return created;
  };
  const restartApp = async (limit?: number) => {
    await app?.close();
    app = await start(limit);
    sessions = app.get(SessionService);
    cookieName = app.get(SessionCookie).name;
  };

  beforeAll(() => restartApp());
  afterAll(() => app?.close());
  beforeEach(() => database.db.delete(rateLimitCounter));

  const http = () => request(app.getHttpServer());
  const personWithSession = async () => {
    const { id } = await createUser(database.db);
    const { token } = await transaction(database.db, (tx) => sessions.create(tx, id, 'vitest'));
    return { id, headers: { Cookie: `${cookieName}=${token}`, Origin: APP } };
  };
  const me = (headers: Record<string, string>) => http().get('/api/auth/me').set(headers);

  it('answers 429 with Retry-After on the 601st request in a minute, and not for another person', async () => {
    await startOfWindow();
    const ada = await personWithSession();
    const ben = await personWithSession();
    // In bursts, to keep the test short; every one of them is a real request.
    for (let sent = 0; sent < 600; sent += 50) {
      const answers = await Promise.all(Array.from({ length: 50 }, () => me(ada.headers)));
      expect(answers.map((answer) => answer.status)).toEqual(Array(50).fill(200));
    }
    const refused = await me(ada.headers);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(apiErrorSchema.parse(refused.body)).toMatchObject({
      code: 'rate_limited',
      message: 'Too many requests. Wait a moment and try again.',
    });
    // The same person stays refused for the rest of the window; another person is not affected.
    expect((await me(ada.headers)).status).toBe(429);
    expect((await me(ben.headers)).status).toBe(200);
  }, 60_000);

  it('counts the sync routes like any other, from the browser and with an API token alike', async () => {
    await restartApp(4);
    await startOfWindow();
    const ada = await personWithSession();
    const created = await http()
      .post('/api/tokens')
      .set(ada.headers)
      .send({ name: 'Agent', scope: 'read', expiresInDays: 30 })
      .expect(201);
    const { secret } = createApiTokenResultSchema.parse(created.body);
    // 1 so far (creating the token). Cookie and token are one person: they share the counter.
    expect((await me(ada.headers)).status).toBe(200);
    expect(
      (
        await http()
          .get('/api/auth/me')
          .set({ Authorization: `Bearer ${secret}` })
      ).status,
    ).toBe(200);
    // The fourth request is a sync pull: counted like any route, and the first one over the limit is the fifth.
    const pull = await http()
      .post('/api/sync/pull')
      .set(ada.headers)
      .send({ protocol_version: 1, workspace_id: '0193f100-0000-7000-8000-0000000000ff', cursor: null });
    expect(pull.status).not.toBe(429);
    const refused = await me(ada.headers);
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    const byToken = await http()
      .get('/api/auth/me')
      .set({ Authorization: `Bearer ${secret}` });
    expect(byToken.status).toBe(429);
    expect(byToken.headers['retry-after']).toBeDefined();
    const push = await http().post('/api/sync/push').set(ada.headers).send({
      protocol_version: 1,
      workspace_id: '0193f100-0000-7000-8000-0000000000ff',
      client_id: 'x',
      mutations: [],
    });
    expect(push.status).toBe(429);
    // The counter is the person's, by user id.
    const rows = await database.db
      .select({ key: rateLimitCounter.key, count: rateLimitCounter.count })
      .from(rateLimitCounter)
      .where(like(rateLimitCounter.key, `${PERSON_REQUEST_LIMIT_NAME}:%`));
    // One hit per request, the refused ones included: token, me, token me, pull, me (429), token me (429), push (429).
    expect(rows).toEqual([{ key: `${PERSON_REQUEST_LIMIT_NAME}:${ada.id}`, count: 7 }]);
  }, 60_000);

  it('counts a valid token that is refused for its scope', async () => {
    await restartApp(100);
    await startOfWindow();
    const ada = await personWithSession();
    const created = await http()
      .post('/api/tokens')
      .set(ada.headers)
      .send({ name: 'Reader', scope: 'read', expiresInDays: 30 })
      .expect(201);
    const { secret } = createApiTokenResultSchema.parse(created.body);
    // A read token at a route that needs a read_write one.
    const refused = await http()
      .post('/api/workspaces/0193f100-0000-7000-8000-0000000000ff/issues')
      .set({ Authorization: `Bearer ${secret}` })
      .send({});
    expect(refused.status).toBe(403);
    const [row] = await database.db
      .select({ count: rateLimitCounter.count })
      .from(rateLimitCounter)
      .where(eq(rateLimitCounter.key, `${PERSON_REQUEST_LIMIT_NAME}:${ada.id}`));
    // The token's creation and the refused request.
    expect(row?.count).toBe(2);
  }, 60_000);

  it('does not count public routes or requests that are not signed in', async () => {
    await restartApp(2);
    for (let i = 0; i < 5; i++) {
      await http().get('/api/health').expect(200);
      await me({ Cookie: `${cookieName}=${'a'.repeat(43)}` }).expect(401);
    }
    const rows = await database.db
      .select()
      .from(rateLimitCounter)
      .where(like(rateLimitCounter.key, `${PERSON_REQUEST_LIMIT_NAME}:%`));
    expect(rows).toEqual([]);
    const ada = await personWithSession();
    await me(ada.headers).expect(200);
    await me(ada.headers).expect(200);
    await me(ada.headers).expect(429);
    // Deleting the counters gives the person their limit back.
    await database.db
      .delete(rateLimitCounter)
      .where(eq(rateLimitCounter.key, `${PERSON_REQUEST_LIMIT_NAME}:${ada.id}`));
    await me(ada.headers).expect(200);
  }, 60_000);
});
