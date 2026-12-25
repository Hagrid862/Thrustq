import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, createApiTokenResultSchema } from '@thrustq/shared';
import { eq, like, max } from 'drizzle-orm';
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
import { carryCounts, setCounts } from '../test/rate-limit.js';
import { ActorResolver, SessionActorResolver } from './actor-resolver.js';
import { PERSON_REQUEST_LIMIT_NAME, PERSON_TOKEN_REQUEST_LIMIT_NAME } from './person-limiter.js';

const APP = 'https://thrustq.example.test';

/** The two counters of `PersonLimiter`, both in windows of a minute. */
const BROWSER = { name: PERSON_REQUEST_LIMIT_NAME, windowSeconds: 60 };
const TOKENS = { name: PERSON_TOKEN_REQUEST_LIMIT_NAME, windowSeconds: 60 };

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
    const ada = await personWithSession();
    const ben = await personWithSession();
    await me(ada.headers).expect(200);
    // As if 599 had been sent: the 600th passes, the next one does not.
    await setCounts(database.db, BROWSER, 599);
    await me(ada.headers).expect(200);
    await carryCounts(database.db, BROWSER);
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

  it('counts the sync routes like any other, and the browser and API tokens each on their own counter', async () => {
    await restartApp(3);
    const ada = await personWithSession();
    const tokenHeaders = async (name: string) => {
      const created = await http()
        .post('/api/tokens')
        .set(ada.headers)
        .send({ name, scope: 'read', expiresInDays: 30 })
        .expect(201);
      await carryCounts(database.db, BROWSER);
      return { Authorization: `Bearer ${createApiTokenResultSchema.parse(created.body).secret}` };
    };
    const first = await tokenHeaders('Agent');
    const second = await tokenHeaders('Script');
    // The browser has made two requests (the tokens). The third is a sync pull: counted like any route.
    const pull = await http()
      .post('/api/sync/pull')
      .set(ada.headers)
      .send({ protocol_version: 1, workspace_id: '0193f100-0000-7000-8000-0000000000ff', cursor: null });
    expect(pull.status).not.toBe(429);
    await carryCounts(database.db, BROWSER);
    const push = await http().post('/api/sync/push').set(ada.headers).send({
      protocol_version: 1,
      workspace_id: '0193f100-0000-7000-8000-0000000000ff',
      client_id: 'x',
      mutations: [],
    });
    expect(push.status).toBe(429);
    expect(push.headers['retry-after']).toBeDefined();
    // The tokens have their own count, one for all of them.
    for (const headers of [first, second, first]) {
      await me(headers).expect(200);
      await carryCounts(database.db, TOKENS);
    }
    const byToken = await me(second);
    expect(byToken.status).toBe(429);
    expect(byToken.headers['retry-after']).toBeDefined();
    // Both counters are the person's, by user id. One hit per request, the refused ones included.
    const rows = await database.db
      .select({ key: rateLimitCounter.key, count: max(rateLimitCounter.count) })
      .from(rateLimitCounter)
      .where(like(rateLimitCounter.key, 'person_%'))
      .groupBy(rateLimitCounter.key)
      .orderBy(rateLimitCounter.key);
    expect(rows).toEqual([
      { key: `${PERSON_REQUEST_LIMIT_NAME}:${ada.id}`, count: 4 },
      { key: `${PERSON_TOKEN_REQUEST_LIMIT_NAME}:${ada.id}`, count: 4 },
    ]);
  }, 60_000);

  it('lets the browser revoke a token that has used up its limit', async () => {
    await restartApp(3);
    const ada = await personWithSession();
    const created = await http()
      .post('/api/tokens')
      .set(ada.headers)
      .send({ name: 'Runaway', scope: 'read', expiresInDays: 30 })
      .expect(201);
    const { token, secret } = createApiTokenResultSchema.parse(created.body);
    const byToken = { Authorization: `Bearer ${secret}` };
    for (let i = 0; i < 3; i++) {
      await me(byToken).expect(200);
      await carryCounts(database.db, TOKENS);
    }
    await me(byToken).expect(429);

    await http().delete(`/api/tokens/${token.id}`).set(ada.headers).expect(200);
    await me(byToken).expect(401);
  }, 60_000);

  it('counts a valid token that is refused for its scope', async () => {
    await restartApp(100);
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
      .where(eq(rateLimitCounter.key, `${PERSON_TOKEN_REQUEST_LIMIT_NAME}:${ada.id}`));
    // The refused request.
    expect(row?.count).toBe(1);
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
    for (let i = 0; i < 2; i++) {
      await me(ada.headers).expect(200);
      await carryCounts(database.db, BROWSER);
    }
    await me(ada.headers).expect(429);
    // Deleting the counters gives the person their limit back.
    await database.db
      .delete(rateLimitCounter)
      .where(eq(rateLimitCounter.key, `${PERSON_REQUEST_LIMIT_NAME}:${ada.id}`));
    await me(ada.headers).expect(200);
  }, 60_000);
});
