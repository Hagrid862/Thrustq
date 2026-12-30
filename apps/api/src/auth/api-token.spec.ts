import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { Controller, Get, type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  API_TOKEN_MAX_ACTIVE,
  API_TOKEN_PATTERN,
  apiErrorSchema,
  apiTokenListSchema,
  apiTokenSchema,
  createApiTokenResultSchema,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllowApiToken } from '../actor/actor.guard.js';
import { ActorResolver, SessionActorResolver } from '../actor/actor-resolver.js';
import { API_TOKEN_FAILURE_IP_LIMIT, API_TOKEN_FAILURE_TOKEN_LIMIT, bearerOf } from '../actor/token-actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { transaction } from '../database/database.js';
import { apiToken, rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { setCounts } from '../test/rate-limit.js';
import { API_TOKEN_CREATE_LIMIT, ApiTokenService, createApiTokenSecret, hashApiToken } from './api-token.service.js';
import { SessionService } from './session.service.js';
import { SessionCookie } from './session-cookie.js';

const APP = 'https://thrustq.example.test';
const UUID7 = '0193f300-0000-7000-8000-000000000001';

/** Test-only: one route per way of opting in, and one that does not. Registered only in this file's app. */
@Controller('test-scope')
class ScopeController {
  @Get('read')
  @AllowApiToken('read')
  read() {
    return { route: 'read' };
  }

  @Get('write')
  @AllowApiToken('read_write')
  write() {
    return { route: 'write' };
  }

  @Get('closed')
  closed() {
    return { route: 'closed' };
  }
}

describe('the shape of a token', () => {
  it('is tq_pat_ and 32 random bytes as base64url (50 characters), different every time, and hashes to 32 bytes', () => {
    const first = createApiTokenSecret();
    expect(first).toMatch(API_TOKEN_PATTERN);
    expect(first).toMatch(/^tq_pat_[A-Za-z0-9_-]{43}$/);
    expect(first).toHaveLength(50);
    expect(createApiTokenSecret()).not.toBe(first);
    expect(hashApiToken(first)).toHaveLength(32);
    expect(hashApiToken(first).equals(createHash('sha256').update(first).digest())).toBe(true);
  });

  it('does not accept the old tq_ shape, a short value or another prefix', () => {
    const body = 'A'.repeat(43);
    expect(`tq_pat_${body}`).toMatch(API_TOKEN_PATTERN);
    for (const value of [`tq_${body}`, `tq_pat_${body.slice(1)}`, `tq_pat_${body}A`, `xx_pat_${body}`, '']) {
      expect(value).not.toMatch(API_TOKEN_PATTERN);
    }
  });

  it('reads only a bearer header: other schemes and no header are not a token', () => {
    const header = (authorization?: string) => bearerOf({ headers: { authorization } });
    expect(header()).toBeUndefined();
    expect(header('Basic abc')).toBeUndefined();
    expect(header('Bearerish abc')).toBeUndefined();
    expect(header('Bearer tq_pat_abc')).toBe('tq_pat_abc');
    expect(header('bearer   tq_pat_abc ')).toBe('tq_pat_abc');
    expect(header('Bearer')).toBe('');
    expect(header('Bearer ')).toBe('');
  });
});

describe.runIf(hasTestDatabase)('API tokens on the API', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let sessions: SessionService;
  let tokens: ApiTokenService;
  let cookieName: string;

  beforeAll(async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: APP,
    });
    const module = await Test.createTestingModule({ imports: [AppModule], controllers: [ScopeController] })
      .overrideProvider(CONFIG)
      .useValue(config)
      // The app exactly as it runs: no test header (src/test/actor.ts).
      .overrideProvider(ActorResolver)
      .useClass(SessionActorResolver)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    sessions = app.get(SessionService);
    tokens = app.get(ApiTokenService);
    cookieName = app.get(SessionCookie).name;
  });

  afterAll(() => app?.close());
  // Each test starts with no failed lookups counted: they all come from the same address.
  beforeEach(() => database.db.delete(rateLimitCounter));
  afterEach(() => vi.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const signIn = async (userId: string) => {
    const { token } = await transaction(database.db, (tx) => sessions.create(tx, userId, 'vitest'));
    return { Cookie: `${cookieName}=${token}`, Origin: APP };
  };
  const bearer = (secret: string) => ({ Authorization: `Bearer ${secret}` });
  /** A person with an account, their browser session and a way to make tokens of every kind. */
  const person = async () => {
    const { id: userId } = await createUser(database.db);
    const browser = await signIn(userId);
    const make = async (scope: 'read' | 'read_write', expiresInDays = 30, name = 'Test token') => {
      const response = await http().post('/api/tokens').set(browser).send({ name, scope, expiresInDays });
      expect(response.status, JSON.stringify(response.body)).toBe(201);
      return createApiTokenResultSchema.parse(response.body);
    };
    return { userId, browser, make };
  };
  const withoutRequestId = (body: unknown) => {
    const { requestId: _requestId, ...rest } = apiErrorSchema.parse(body);
    return rest;
  };
  /** The failed lookups counted so far (the creation limit's counter is not one). */
  const failures = async () =>
    (await database.db.select().from(rateLimitCounter)).filter((row) => row.key.startsWith('api_token_failure:'));

  describe('creating and listing', () => {
    it('makes a token whose secret matches the pattern, and stores only a 32-byte hash that is not the secret', async () => {
      const { userId, browser } = await person();
      const response = await http()
        .post('/api/tokens')
        .set(browser)
        .send({ name: '  Claude on my laptop ', scope: 'read', expiresInDays: 90 });
      expect(response.status).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const { token, secret } = createApiTokenResultSchema.parse(response.body);
      expect(secret).toMatch(API_TOKEN_PATTERN);
      expect(token).toMatchObject({ name: 'Claude on my laptop', scope: 'read', lastUsedAt: null });
      const days = (Date.parse(token.expiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(89.9);
      expect(days).toBeLessThan(90.1);

      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      expect(row?.userId).toBe(userId);
      expect(row?.tokenHash).toHaveLength(32);
      expect(row?.tokenHash.equals(hashApiToken(secret))).toBe(true);
      expect(row?.tokenHash.toString('utf8')).not.toBe(secret);
      expect(JSON.stringify(row)).not.toContain(secret);
    });

    it('never shows the secret or a hash again: not in the token of the answer, not in the list, not in /self', async () => {
      const { browser, make } = await person();
      const { token, secret } = await make('read_write');
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      const hashes = [
        row?.tokenHash.toString('hex'),
        row?.tokenHash.toString('base64'),
        row?.tokenHash.toString('base64url'),
      ];
      const list = await http().get('/api/tokens').set(browser);
      const self = await http().get('/api/tokens/self').set(bearer(secret));
      expect(list.status).toBe(200);
      expect(self.status).toBe(200);
      for (const text of [JSON.stringify(token), list.text, self.text]) {
        expect(text).not.toContain(secret);
        for (const hash of hashes) expect(text).not.toContain(hash as string);
      }
      expect(apiTokenListSchema.parse(list.body).tokens).toEqual([token]);
      expect(Object.keys(list.body.tokens[0]).sort()).toEqual(
        ['createdAt', 'expiresAt', 'id', 'lastUsedAt', 'name', 'scope', 'workspace'].sort(),
      );
    });

    it.each([
      ['no name', { scope: 'read', expiresInDays: 30 }],
      ['an empty name', { name: '   ', scope: 'read', expiresInDays: 30 }],
      ['a name over 80 characters', { name: 'x'.repeat(81), scope: 'read', expiresInDays: 30 }],
      ['an unknown scope', { name: 'a', scope: 'admin', expiresInDays: 30 }],
      ['no scope', { name: 'a', expiresInDays: 30 }],
      ['no expiry', { name: 'a', scope: 'read' }],
      ['an expiry of 0 days', { name: 'a', scope: 'read', expiresInDays: 0 }],
      ['an expiry over a year', { name: 'a', scope: 'read', expiresInDays: 366 }],
      ['a fractional expiry', { name: 'a', scope: 'read', expiresInDays: 1.5 }],
      ['an extra field', { name: 'a', scope: 'read', expiresInDays: 30, userId: UUID7 }],
    ])('refuses %s with 400', async (_name, body) => {
      const { browser, userId } = await person();
      const response = await http().post('/api/tokens').set(browser).send(body);
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
      expect(await database.db.select().from(apiToken).where(eq(apiToken.userId, userId))).toEqual([]);
    });

    it('accepts an expiry of exactly a year', async () => {
      const { make } = await person();
      const { token } = await make('read', 365);
      expect(Date.parse(token.expiresAt) - Date.now()).toBeLessThanOrEqual(365 * 86_400_000);
    });

    it('refuses the 21st active token with 409, and counts neither revoked nor expired tokens', async () => {
      const { userId, browser, make } = await person();
      const row = (name: string, overrides: Record<string, unknown> = {}) => ({
        userId,
        name,
        tokenHash: randomBytes(32),
        scope: 'read' as const,
        expiresAt: sql`now() + interval '10 days'`,
        ...overrides,
      });
      const active = Array.from({ length: API_TOKEN_MAX_ACTIVE }, (_, i) => row(`active ${i}`));
      await database.db
        .insert(apiToken)
        .values([
          ...active,
          row('revoked', { revokedAt: sql`now()` }),
          row('expired', { expiresAt: sql`now() - interval '1 day'`, createdAt: sql`now() - interval '2 days'` }),
        ]);
      const refused = await http()
        .post('/api/tokens')
        .set(browser)
        .send({ name: 'one too many', scope: 'read', expiresInDays: 1 });
      expect(refused.status).toBe(409);
      expect(apiErrorSchema.parse(refused.body)).toMatchObject({
        code: 'conflict',
        message: 'You have 20 active tokens. Revoke one first.',
      });
      // Revoking one makes room.
      const [first] = await database.db.select().from(apiToken).where(eq(apiToken.name, 'active 0'));
      expect((await http().delete(`/api/tokens/${first?.id}`).set(browser)).status).toBe(200);
      await make('read');
    });

    it('makes at most the limit of tokens when requests race', async () => {
      const { userId, browser } = await person();
      const row = (name: string) => ({
        userId,
        name,
        tokenHash: randomBytes(32),
        scope: 'read' as const,
        expiresAt: sql`now() + interval '10 days'`,
      });
      await database.db
        .insert(apiToken)
        .values(Array.from({ length: API_TOKEN_MAX_ACTIVE - 2 }, (_, i) => row(`active ${i}`)));
      const answers = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          http()
            .post('/api/tokens')
            .set(browser)
            .send({ name: `racer ${i}`, scope: 'read', expiresInDays: 1 }),
        ),
      );
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 201, 409, 409, 409]);
    });

    it('lists only the person’s own tokens that are not revoked, newest first, expired ones included', async () => {
      const mine = await person();
      const other = await person();
      const first = await mine.make('read', 30, 'first');
      const second = await mine.make('read_write', 30, 'second');
      const revoked = await mine.make('read', 30, 'revoked');
      const expired = await mine.make('read', 30, 'expired');
      await other.make('read', 30, 'not mine');
      await http().delete(`/api/tokens/${revoked.token.id}`).set(mine.browser);
      await database.db
        .update(apiToken)
        .set({ expiresAt: sql`now() - interval '1 day'`, createdAt: sql`now() - interval '2 days'` })
        .where(eq(apiToken.id, expired.token.id));
      const list = apiTokenListSchema.parse((await http().get('/api/tokens').set(mine.browser)).body);
      expect(list.tokens.map((token) => token.id).sort()).toEqual(
        [first.token.id, second.token.id, expired.token.id].sort(),
      );
    });

    it('makes at most 20 tokens an hour, with Retry-After', async () => {
      const { browser } = await person();
      const create = () => http().post('/api/tokens').set(browser).send({ name: 'x', scope: 'read', expiresInDays: 1 });
      expect((await create()).status).toBe(201);
      await setCounts(database.db, API_TOKEN_CREATE_LIMIT, API_TOKEN_CREATE_LIMIT.limit - 1);
      expect((await create()).status).toBe(201);
      await setCounts(database.db, API_TOKEN_CREATE_LIMIT, API_TOKEN_CREATE_LIMIT.limit);
      const response = await create();
      expect(response.status).toBe(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('revoking', () => {
    it('stops the token on its next request, and revoking again is fine', async () => {
      const { browser, make } = await person();
      const { token, secret } = await make('read_write');
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
      const first = await http().delete(`/api/tokens/${token.id}`).set(browser);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ id: token.id, name: token.name, scope: 'read_write' });
      expect((await http().delete(`/api/tokens/${token.id}`).set(browser)).status).toBe(200);
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(401);
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      expect(row?.revokedAt).toBeInstanceOf(Date);
    });

    it('is 404, the same as for no token, for another person’s token, which keeps working', async () => {
      const mine = await person();
      const other = await person();
      const { token, secret } = await other.make('read');
      const foreign = await http().delete(`/api/tokens/${token.id}`).set(mine.browser);
      const missing = await http().delete(`/api/tokens/${UUID7}`).set(mine.browser);
      expect(foreign.status).toBe(404);
      expect(withoutRequestId(foreign.body)).toEqual(withoutRequestId(missing.body));
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
    });

    it('takes effect on the next request for an expired token too', async () => {
      const { make } = await person();
      const { token, secret } = await make('read');
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
      await database.db
        .update(apiToken)
        .set({ expiresAt: sql`now() - interval '1 second'`, createdAt: sql`now() - interval '2 days'` })
        .where(eq(apiToken.id, token.id));
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(401);
    });
  });

  describe('a token revoking itself', () => {
    it('ends a token of either scope, and no other', async () => {
      const { make } = await person();
      const kept = await make('read_write', 30, 'kept');
      for (const scope of ['read', 'read_write'] as const) {
        const { token, secret } = await make(scope, 30, `${scope} token`);
        const response = await http().delete('/api/tokens/self').set(bearer(secret));
        expect(response.status, scope).toBe(200);
        expect(response.body).toMatchObject({ id: token.id, scope });
        expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(401);
        expect((await http().delete('/api/tokens/self').set(bearer(secret))).status).toBe(401);
        const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
        expect(row?.revokedAt).toBeInstanceOf(Date);
      }
      expect((await http().get('/api/auth/me').set(bearer(kept.secret))).status).toBe(200);
    });

    it('is 404 for a browser session, which has no token of its own', async () => {
      const { browser, make } = await person();
      const { secret } = await make('read');
      expect((await http().delete('/api/tokens/self').set(browser)).status).toBe(404);
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
    });
  });

  describe('a token on the routes of tokens', () => {
    it('POST /api/tokens, GET /api/tokens and DELETE /api/tokens/{tokenId} are 403 for a token of either scope, and change nothing', async () => {
      const { userId, make } = await person();
      for (const scope of ['read', 'read_write'] as const) {
        const { token, secret } = await make(scope, 30, `${scope} token`);
        for (const call of [
          http().post('/api/tokens').send({ name: 'minted', scope: 'read_write', expiresInDays: 365 }),
          http().get('/api/tokens'),
          http().delete(`/api/tokens/${token.id}`),
        ]) {
          const response = await call.set(bearer(secret));
          expect(response.status).toBe(403);
          expect(withoutRequestId(response.body)).toEqual({
            code: 'forbidden',
            message: 'This route needs a browser session, not an API token',
          });
        }
      }
      const rows = await database.db.select().from(apiToken).where(eq(apiToken.userId, userId)).orderBy(apiToken.name);
      expect(rows.map((row) => [row.name, row.revokedAt, row.lastUsedAt])).toEqual([
        ['read token', null, null],
        ['read_write token', null, null],
      ]);
    });

    it('GET /api/tokens/self gives a token its own metadata, and a cookie 404', async () => {
      const { browser, make } = await person();
      const { token, secret } = await make('read', 7, 'Deploy script');
      const self = await http().get('/api/tokens/self').set(bearer(secret));
      expect(self.status).toBe(200);
      expect(self.headers['cache-control']).toBe('no-store');
      expect(apiTokenSchema.parse(self.body)).toMatchObject({ id: token.id, name: 'Deploy script', scope: 'read' });
      const withCookie = await http().get('/api/tokens/self').set(browser);
      expect(withCookie.status).toBe(404);
      expect(apiErrorSchema.parse(withCookie.body).code).toBe('not_found');
      expect((await http().get('/api/tokens/self')).status).toBe(401);
    });
  });

  describe('scope', () => {
    it('lets any token on a read route, and only a read_write token on a read_write route (403 for read)', async () => {
      const { make } = await person();
      const read = (await make('read')).secret;
      const write = (await make('read_write')).secret;
      expect((await http().get('/api/test-scope/read').set(bearer(read))).status).toBe(200);
      expect((await http().get('/api/test-scope/read').set(bearer(write))).status).toBe(200);
      expect((await http().get('/api/test-scope/write').set(bearer(write))).status).toBe(200);
      const refused = await http().get('/api/test-scope/write').set(bearer(read));
      expect(refused.status).toBe(403);
      expect(withoutRequestId(refused.body)).toEqual({ code: 'forbidden', message: 'This API token can only read' });
    });

    it('is deny by default: a handler without @AllowApiToken is 403 for a read_write token, and no lookup is made', async () => {
      const { make } = await person();
      const { token, secret } = await make('read_write');
      const refused = await http().get('/api/test-scope/closed').set(bearer(secret));
      expect(refused.status).toBe(403);
      // Not looked up: no use written and no failure counted, not even for a made-up token.
      const garbage = await http().get('/api/test-scope/closed').set(bearer(createApiTokenSecret()));
      expect(garbage.status).toBe(403);
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      expect(row?.lastUsedAt).toBeNull();
      expect(await failures()).toEqual([]);
    });

    it('acts as the owner: /api/auth/me answers the token’s person', async () => {
      const { userId, make } = await person();
      const { secret } = await make('read');
      const me = await http().get('/api/auth/me').set(bearer(secret));
      expect(me.status).toBe(200);
      expect(me.body.user.id).toBe(userId);
    });
  });

  describe('precedence, Origin and public routes', () => {
    it('answers 401 to a valid cookie with an invalid bearer: the cookie is never consulted', async () => {
      const { browser } = await person();
      expect((await http().get('/api/auth/me').set(browser)).status).toBe(200);
      for (const authorization of [`Bearer ${createApiTokenSecret()}`, 'Bearer', 'Bearer not-a-token']) {
        const response = await http()
          .get('/api/auth/me')
          .set({ ...browser, Authorization: authorization });
        expect(response.status, authorization).toBe(401);
      }
    });

    it('answers 403 to a valid cookie with a valid bearer on a cookie-only route: the cookie does not rescue it', async () => {
      const { browser, make } = await person();
      const { secret } = await make('read_write');
      const response = await http()
        .get('/api/tokens')
        .set({ ...browser, ...bearer(secret) });
      expect(response.status).toBe(403);
    });

    it('ignores another Authorization scheme, so the cookie still works', async () => {
      const { browser } = await person();
      const response = await http()
        .get('/api/auth/me')
        .set({ ...browser, Authorization: 'Basic dXNlcjpwYXNz' });
      expect(response.status).toBe(200);
    });

    it('treats a bearer value that is not a tq_pat_ token as an invalid token (401), also with a valid-looking old shape', async () => {
      for (const value of [`tq_${'A'.repeat(43)}`, 'abc', `Bearer ${'A'.repeat(43)}`]) {
        expect((await http().get('/api/auth/me').set(bearer(value))).status).toBe(401);
      }
    });

    it('answers a @Public() route normally with a garbage bearer, and counts no failure', async () => {
      const response = await http()
        .post('/api/auth/sign-out')
        .set({ Origin: APP, ...bearer('garbage') })
        .send({});
      expect(response.status).toBe(200);
      expect((await http().get('/api/health').set(bearer('garbage'))).status).toBe(200);
      expect(await failures()).toEqual([]);
    });

    it('refuses a token POST with a foreign Origin with 403 before any lookup (no failure counted)', async () => {
      const { make } = await person();
      const { token, secret } = await make('read_write');
      const response = await http()
        .post('/api/tokens')
        .set({ Origin: 'https://evil.test', ...bearer(secret) })
        .send({ name: 'x', scope: 'read', expiresInDays: 1 });
      expect(response.status).toBe(403);
      expect(response.body.message).toBe('This request must come from the Thrustq web app');
      const garbage = await http()
        .post('/api/tokens')
        .set({ Origin: 'https://evil.test', ...bearer('tq_pat_nope') })
        .send({});
      expect(garbage.status).toBe(403);
      expect(await failures()).toEqual([]);
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      expect(row?.lastUsedAt).toBeNull();
    });
  });

  describe('a token that is not valid', () => {
    const expectUnauthorized = async (secret: string) => {
      const response = await http().get('/api/auth/me').set(bearer(secret));
      expect(response.status).toBe(401);
      return withoutRequestId(response.body);
    };

    it('gets the same 401, deep-equal to the cookie’s, whether unknown, malformed, revoked or expired', async () => {
      const { browser, userId, make } = await person();
      const revoked = await make('read_write');
      await http().delete(`/api/tokens/${revoked.token.id}`).set(browser);
      const expired = await make('read_write');
      await database.db
        .update(apiToken)
        .set({ expiresAt: sql`now() - interval '1 second'`, createdAt: sql`now() - interval '2 days'` })
        .where(eq(apiToken.id, expired.token.id));
      const valid = await make('read');
      expect(await database.db.select().from(apiToken).where(eq(apiToken.userId, userId))).toHaveLength(3);
      const cookie401 = withoutRequestId((await http().get('/api/auth/me')).body);

      const bodies = [
        await expectUnauthorized(createApiTokenSecret()),
        await expectUnauthorized('not-a-token'),
        await expectUnauthorized('tq_pat_short'),
        await expectUnauthorized(valid.secret.replace(/^tq_pat_/, 'zz_pat_')),
        await expectUnauthorized(valid.secret.slice(0, -1)),
        await expectUnauthorized(revoked.secret),
        await expectUnauthorized(expired.secret),
        await expectUnauthorized(''),
      ];
      for (const body of bodies) expect(body).toEqual(cookie401);
      expect(cookie401).toEqual({ code: 'unauthorized', message: 'Sign in to continue' });
      expect((await http().get('/api/auth/me').set(bearer(valid.secret))).status).toBe(200);
    });

    it('counts failed lookups per address: the 31st is 429 with Retry-After, and a valid token still gets 200', async () => {
      const { make } = await person();
      const { secret } = await make('read');
      const guess = () => http().get('/api/auth/me').set(bearer(createApiTokenSecret()));
      expect((await guess()).status).toBe(401);
      await setCounts(database.db, API_TOKEN_FAILURE_IP_LIMIT, API_TOKEN_FAILURE_IP_LIMIT.limit - 1);
      expect((await guess()).status).toBe(401);
      await setCounts(database.db, API_TOKEN_FAILURE_IP_LIMIT, API_TOKEN_FAILURE_IP_LIMIT.limit);
      const limited = await guess();
      expect(limited.status).toBe(429);
      expect(apiErrorSchema.parse(limited.body).code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
    });

    it('counts failed lookups of one and the same value, whatever the address: the 11th is 429', async () => {
      const guess = createApiTokenSecret();
      const attempt = () => http().get('/api/auth/me').set(bearer(guess));
      expect((await attempt()).status).toBe(401);
      await setCounts(database.db, API_TOKEN_FAILURE_TOKEN_LIMIT, API_TOKEN_FAILURE_TOKEN_LIMIT.limit - 1);
      expect((await attempt()).status).toBe(401);
      await setCounts(database.db, API_TOKEN_FAILURE_TOKEN_LIMIT, API_TOKEN_FAILURE_TOKEN_LIMIT.limit);
      const limited = await attempt();
      expect(limited.status).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // A different value from the same address is still a plain 401.
      expect((await http().get('/api/auth/me').set(bearer(createApiTokenSecret()))).status).toBe(401);
      // The counter's key holds a hash of the value, never the value.
      const keys = (await failures()).map((row) => row.key);
      expect(keys.filter((key) => key.includes(guess))).toEqual([]);
    });

    it('stops working with its owner: deleting the person deletes their tokens', async () => {
      const { userId, make } = await person();
      const { secret } = await make('read');
      await database.db.execute(sql`delete from "user" where id = ${userId}`);
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(401);
    });
  });

  describe('last use', () => {
    it('is written at most once a minute', async () => {
      const { make } = await person();
      const { token, secret } = await make('read');
      const lastUsed = async () => {
        const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
        return row?.lastUsedAt ?? null;
      };
      expect(await lastUsed()).toBeNull();
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
      const first = await lastUsed();
      expect(first).toBeInstanceOf(Date);
      // Used again within the minute: no write.
      await http().get('/api/auth/me').set(bearer(secret));
      await http().get('/api/auth/me').set(bearer(secret));
      expect(await lastUsed()).toEqual(first);
      // The stored value moved back two minutes: written again.
      await database.db
        .update(apiToken)
        .set({ lastUsedAt: sql`now() - interval '2 minutes'` })
        .where(eq(apiToken.id, token.id));
      await http().get('/api/auth/me').set(bearer(secret));
      expect((await lastUsed())?.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it('shows in the list, and does not write for a token that was revoked', async () => {
      const { browser, make, userId } = await person();
      const { token, secret } = await make('read');
      await http().get('/api/auth/me').set(bearer(secret));
      const list = apiTokenListSchema.parse((await http().get('/api/tokens').set(browser)).body);
      expect(list.tokens[0]?.lastUsedAt).not.toBeNull();
      await database.db
        .update(apiToken)
        .set({ revokedAt: sql`now()`, lastUsedAt: null })
        .where(eq(apiToken.id, token.id));
      expect(await tokens.authenticate(secret)).toBeNull();
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.userId, userId));
      expect(row?.lastUsedAt).toBeNull();
    });
  });

  describe('secrets never leak', () => {
    it('keeps a canary token out of the log and every error body through create, use, failed use, 429 and revoke', async () => {
      const lines: string[] = [];
      const record = (...args: unknown[]) => void lines.push(JSON.stringify(args));
      vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(record);
      const { userId, browser, make } = await person();
      const { token, secret } = await make('read_write');
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      const responses: request.Response[] = [];
      responses.push(await http().get('/api/auth/me').set(bearer(secret)));
      responses.push(await http().get('/api/tokens/self').set(bearer(secret)));
      responses.push(await http().get('/api/tokens').set(bearer(secret)));
      responses.push(await http().delete(`/api/tokens/${token.id}`).set(browser));
      // Failed use of the now revoked canary, then again with the limit on the presented value already reached.
      responses.push(await http().get('/api/auth/me').set(bearer(secret)));
      await setCounts(database.db, API_TOKEN_FAILURE_TOKEN_LIMIT, API_TOKEN_FAILURE_TOKEN_LIMIT.limit);
      responses.push(await http().get('/api/auth/me').set(bearer(secret)));
      expect(responses.at(-1)?.status).toBe(429);

      const hash = row?.tokenHash as Buffer;
      const presented = createHash('sha256').update(secret).digest('hex');
      const output = lines.join('\n');
      const everything = [output, ...responses.map((response) => response.text + JSON.stringify(response.headers))];
      for (const text of everything) {
        for (const forbidden of [
          secret,
          `Bearer ${secret}`,
          hash.toString('hex'),
          hash.toString('base64'),
          presented,
        ]) {
          expect(text).not.toContain(forbidden);
        }
        expect(text).not.toMatch(/tq_pat_[A-Za-z0-9_-]{20,}/);
      }
      expect(output).toContain('api_token_created');
      expect(output).toContain('api_token_revoked');
      expect(output).toContain('api_token_rate_limited');
      expect(output).toContain(token.id);
      expect(output).toContain(userId);
    });

    it('has no string that matches the token pattern anywhere in the OpenAPI contract, and describes the new routes', () => {
      const contract = JSON.stringify(openApiDocument(app));
      expect(contract).toContain('/api/tokens/self');
      expect(contract).not.toMatch(/tq_pat_[A-Za-z0-9_-]{43}/);
      expect(contract).not.toMatch(/tq_pat_[A-Za-z0-9_-]{20,}/);
    });
  });
});
