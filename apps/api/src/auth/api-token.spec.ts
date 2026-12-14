import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  API_TOKEN_PATTERN,
  apiErrorSchema,
  apiTokenListSchema,
  createApiTokenResultSchema,
  currentUserSchema,
  SYNC_PROTOCOL_VERSION,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActorResolver, HttpActorResolver } from '../actor/actor-resolver.js';
import { API_TOKEN_FAILURE_IP_LIMIT, API_TOKEN_FAILURE_TOKEN_LIMIT, bearerOf } from '../actor/token-actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { transaction } from '../database/database.js';
import { apiToken, rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, createWorkspaceMember } from '../test/factories.js';
import { API_TOKEN_CREATE_LIMIT, ApiTokenService, createApiTokenSecret, hashApiToken } from './api-token.service.js';
import { SessionService } from './session.service.js';
import { SessionCookie } from './session-cookie.js';

const APP = 'https://thrustq.example.test';
const UUID7 = '0193f300-0000-7000-8000-000000000001';

describe('the shape of a token', () => {
  it('is tq_ and 32 random bytes as base64url, different every time, and hashes to 32 bytes', () => {
    const first = createApiTokenSecret();
    expect(first).toMatch(API_TOKEN_PATTERN);
    expect(first).toHaveLength(46);
    expect(createApiTokenSecret()).not.toBe(first);
    expect(hashApiToken(first)).toHaveLength(32);
    expect(hashApiToken(first).equals(createHash('sha256').update(first).digest())).toBe(true);
  });

  it('reads only a bearer header: other schemes and no header are not a token', () => {
    const header = (authorization?: string) => bearerOf({ headers: { authorization } });
    expect(header()).toBeUndefined();
    expect(header('Basic abc')).toBeUndefined();
    expect(header('Bearerish abc')).toBeUndefined();
    expect(header('Bearer tq_abc')).toBe('tq_abc');
    expect(header('bearer   tq_abc ')).toBe('tq_abc');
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
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      // The app exactly as it runs: no test header (src/test/actor.ts).
      .overrideProvider(ActorResolver)
      .useClass(HttpActorResolver)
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
  const push = () =>
    http()
      .post('/api/sync/push')
      .send({
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: UUID7,
        client_id: UUID7,
        mutations: [{ mutation_id: UUID7, name: 'label.create', args: { id: UUID7, name: 'bug', color: 'orange' } }],
      });

  describe('POST /api/tokens, GET /api/tokens and DELETE /api/tokens/{tokenId}', () => {
    it('makes a token, shows its secret once and stores only its hash', async () => {
      const { userId, browser } = await person();
      const response = await http()
        .post('/api/tokens')
        .set(browser)
        .send({ name: '  Claude on my laptop ', scope: 'read', expiresInDays: 90 });
      expect(response.status).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const { token, secret } = createApiTokenResultSchema.parse(response.body);
      expect(token).toMatchObject({ name: 'Claude on my laptop', scope: 'read', lastUsedAt: null });
      const days = (Date.parse(token.expiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(89.9);
      expect(days).toBeLessThan(90.1);

      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.id, token.id));
      expect(row?.userId).toBe(userId);
      expect(row?.tokenHash.equals(hashApiToken(secret))).toBe(true);
      // Nothing in the row, or in the answer to a list, is the secret.
      expect(JSON.stringify(row)).not.toContain(secret);
      const list = await http().get('/api/tokens').set(browser);
      expect(list.status).toBe(200);
      expect(list.text).not.toContain(secret);
      expect(list.text).not.toContain(row?.tokenHash.toString('hex'));
      expect(list.text).not.toContain(row?.tokenHash.toString('base64'));
      expect(apiTokenListSchema.parse(list.body).tokens).toEqual([token]);
      expect(Object.keys(list.body.tokens[0]).sort()).toEqual(
        ['createdAt', 'expiresAt', 'id', 'lastUsedAt', 'name', 'scope'].sort(),
      );
    });

    it.each([
      ['no name', { scope: 'read', expiresInDays: 30 }],
      ['an empty name', { name: '   ', scope: 'read', expiresInDays: 30 }],
      ['a name over 80 characters', { name: 'x'.repeat(81), scope: 'read', expiresInDays: 30 }],
      ['an unknown scope', { name: 'a', scope: 'admin', expiresInDays: 30 }],
      ['no expiry', { name: 'a', scope: 'read' }],
      ['an expiry of 0 days', { name: 'a', scope: 'read', expiresInDays: 0 }],
      ['an expiry over a year', { name: 'a', scope: 'read', expiresInDays: 366 }],
      ['a fractional expiry', { name: 'a', scope: 'read', expiresInDays: 1.5 }],
      ['an extra field', { name: 'a', scope: 'read', expiresInDays: 30, userId: UUID7 }],
    ])('refuses %s', async (_name, body) => {
      const { browser } = await person();
      const response = await http().post('/api/tokens').set(browser).send(body);
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
    });

    it('accepts an expiry of exactly a year', async () => {
      const { make } = await person();
      const { token } = await make('read', 365);
      expect(Date.parse(token.expiresAt) - Date.now()).toBeLessThanOrEqual(365 * 86_400_000);
    });

    it('lists only the person’s own tokens that are not revoked, newest first', async () => {
      const mine = await person();
      const other = await person();
      const first = await mine.make('read', 30, 'first');
      const second = await mine.make('read_write', 30, 'second');
      const revoked = await mine.make('read', 30, 'revoked');
      await other.make('read', 30, 'not mine');
      expect((await http().delete(`/api/tokens/${revoked.token.id}`).set(mine.browser)).status).toBe(200);

      const list = apiTokenListSchema.parse((await http().get('/api/tokens').set(mine.browser)).body);
      expect(list.tokens.map((token) => token.name)).toEqual(['second', 'first']);
      expect(list.tokens.map((token) => token.id)).toEqual([second.token.id, first.token.id]);
    });

    it('lists a token that has expired, so the person can see it did', async () => {
      const { userId, browser, make } = await person();
      const { token } = await make('read');
      await database.db
        .update(apiToken)
        .set({ expiresAt: sql`now() - interval '1 day'`, createdAt: sql`now() - interval '2 days'` })
        .where(eq(apiToken.userId, userId));
      const list = apiTokenListSchema.parse((await http().get('/api/tokens').set(browser)).body);
      expect(list.tokens.map((entry) => entry.id)).toEqual([token.id]);
    });

    it('revokes: the token stops working at once, and revoking again is fine', async () => {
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

    it('answers 404, the same as for no token, when the token is another person’s, and leaves it working', async () => {
      const mine = await person();
      const other = await person();
      const { token, secret } = await other.make('read');
      const foreign = await http().delete(`/api/tokens/${token.id}`).set(mine.browser);
      const missing = await http().delete(`/api/tokens/${UUID7}`).set(mine.browser);
      expect(foreign.status).toBe(404);
      expect(withoutRequestId(foreign.body)).toEqual(withoutRequestId(missing.body));
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
    });

    it('refuses to make more than 20 tokens an hour, with Retry-After', async () => {
      const { browser, make } = await person();
      for (let i = 0; i < API_TOKEN_CREATE_LIMIT.limit; i++) await make('read');
      const response = await http()
        .post('/api/tokens')
        .set(browser)
        .send({ name: 'x', scope: 'read', expiresInDays: 1 });
      expect(response.status).toBe(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('needs a session: without one it is 401', async () => {
      for (const call of [
        http().post('/api/tokens').set({ Origin: APP }).send({ name: 'a', scope: 'read', expiresInDays: 1 }),
        http().get('/api/tokens'),
        http().delete(`/api/tokens/${UUID7}`).set({ Origin: APP }),
      ]) {
        expect((await call).status).toBe(401);
      }
    });
  });

  describe('a token cannot manage tokens', () => {
    it.each(['read', 'read_write'] as const)(
      'refuses a %s token on every token route with 403 and changes nothing',
      async (scope) => {
        const { userId, make } = await person();
        const { token, secret } = await make(scope);
        for (const call of [
          http().post('/api/tokens').send({ name: 'minted', scope: 'read_write', expiresInDays: 365 }),
          http().get('/api/tokens'),
          http().delete(`/api/tokens/${token.id}`),
        ]) {
          const response = await call.set(bearer(secret));
          expect(response.status).toBe(403);
          expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
          expect(response.text).not.toContain(secret);
        }
        const rows = await database.db.select().from(apiToken).where(eq(apiToken.userId, userId));
        expect(rows.map((row) => [row.name, row.revokedAt])).toEqual([['Test token', null]]);
      },
    );
  });

  describe('scope', () => {
    it('lets a read token read, as its owner, and refuses it every change with 403', async () => {
      const { userId, make } = await person();
      const { secret } = await make('read');
      const me = await http().get('/api/auth/me').set(bearer(secret));
      expect(me.status).toBe(200);
      expect(currentUserSchema.parse(me.body).user.id).toBe(userId);

      for (const call of [
        push(),
        http()
          .post('/api/invitations')
          .send({ emails: ['a@example.test'] }),
        http().post('/api/invitations/link').send({}),
        http().delete(`/api/invitations/${UUID7}`),
        http().post('/api/workspaces').send({ name: 'Mine' }),
      ]) {
        const response = await call.set(bearer(secret));
        expect(response.status).toBe(403);
        expect(apiErrorSchema.parse(response.body)).toMatchObject({
          code: 'forbidden',
          message: 'This API token can only read',
        });
      }
    });

    it('lets a read token use the POSTs that only read (pull, the access dry run), up to the permission rule', async () => {
      const { make } = await person();
      const { secret } = await make('read');
      const pull = await http()
        .post('/api/sync/pull')
        .set(bearer(secret))
        .send({
          protocol_version: SYNC_PROTOCOL_VERSION,
          workspace_id: UUID7,
          cursor: null,
          held: { teams: [], projects: [] },
        });
      // Past the scope check: the person is in no such workspace.
      expect(pull.status).toBe(404);
      const impact = await http()
        .post(`/api/projects/${UUID7}/access-impact`)
        .set(bearer(secret))
        .send({ access: 'private', stays: [] });
      expect([400, 404]).toContain(impact.status);
    });

    it('lets a read_write token past the scope check on a change, up to the permission rule', async () => {
      const { make } = await person();
      const { secret } = await make('read_write');
      const response = await push().set(bearer(secret));
      // Not a member of that workspace: 404, never 403 for the scope.
      expect(response.status).toBe(404);
    });

    it('gives a token no more than its owner: a member is not an owner, with a token as without', async () => {
      const { userId: member, make } = await (async () => {
        const base = await person();
        return base;
      })();
      const { workspaceId } = await createWorkspaceMember(database.db, { userId: member, role: 'member' });
      const { secret } = await make('read_write');
      const response = await http().get(`/api/workspaces/${workspaceId}/export`).set(bearer(secret));
      expect(response.status).toBe(403);
      expect(apiErrorSchema.parse(response.body).message).not.toContain('token');
    });
  });

  describe('a token that is not valid', () => {
    const expectUnauthorized = async (secret: string) => {
      const response = await http().get('/api/auth/me').set(bearer(secret));
      expect(response.status).toBe(401);
      return withoutRequestId(response.body);
    };

    it('gets the same 401, with the same body, whether unknown, malformed, revoked or expired', async () => {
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

      const bodies = [
        await expectUnauthorized(createApiTokenSecret()),
        await expectUnauthorized('not-a-token'),
        await expectUnauthorized('tq_short'),
        await expectUnauthorized(valid.secret.replace(/^tq_/, 'zz_')),
        await expectUnauthorized(valid.secret.slice(0, -1)),
        await expectUnauthorized(revoked.secret),
        await expectUnauthorized(expired.secret),
        await expectUnauthorized(''),
      ];
      for (const body of bodies) expect(body).toEqual({ code: 'unauthorized', message: 'Sign in to continue' });
      // The one valid token still works.
      expect((await http().get('/api/auth/me').set(bearer(valid.secret))).status).toBe(200);
    });

    it('never falls back to the cookie: a bad bearer header is 401 even with a valid session', async () => {
      const { browser } = await person();
      expect((await http().get('/api/auth/me').set(browser)).status).toBe(200);
      const response = await http()
        .get('/api/auth/me')
        .set({ ...browser, ...bearer(createApiTokenSecret()) });
      expect(response.status).toBe(401);
    });

    it('ignores another Authorization scheme, so the cookie still works', async () => {
      const { browser } = await person();
      const response = await http()
        .get('/api/auth/me')
        .set({ ...browser, Authorization: 'Basic dXNlcjpwYXNz' });
      expect(response.status).toBe(200);
    });

    it('counts failed lookups per address and refuses further failures with 429 and Retry-After', async () => {
      const { make } = await person();
      const { secret } = await make('read');
      for (let i = 0; i < API_TOKEN_FAILURE_IP_LIMIT.limit; i++) {
        const response = await http().get('/api/auth/me').set(bearer(createApiTokenSecret()));
        expect(response.status, `failure ${i + 1}`).toBe(401);
      }
      const limited = await http().get('/api/auth/me').set(bearer(createApiTokenSecret()));
      expect(limited.status).toBe(429);
      expect(apiErrorSchema.parse(limited.body).code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Only failures count: a working token is not slowed by them.
      expect((await http().get('/api/auth/me').set(bearer(secret))).status).toBe(200);
    });

    it('counts failed lookups of one and the same value, whatever the address', async () => {
      const guess = createApiTokenSecret();
      for (let i = 0; i < API_TOKEN_FAILURE_TOKEN_LIMIT.limit; i++) {
        expect((await http().get('/api/auth/me').set(bearer(guess)).set('X-Forwarded-For', `10.0.0.${i}`)).status).toBe(
          401,
        );
      }
      const limited = await http().get('/api/auth/me').set(bearer(guess));
      expect(limited.status).toBe(429);
      // A different value from the same address is still a plain 401.
      expect((await http().get('/api/auth/me').set(bearer(createApiTokenSecret()))).status).toBe(401);
      // The counter's key holds a hash of the value, never the value.
      const keys = (await database.db.select({ key: rateLimitCounter.key }).from(rateLimitCounter)).map(
        (row) => row.key,
      );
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
      expect(await tokens.authenticate(secret)).toMatchObject({ tokenId: token.id, scope: 'read' });
      const first = await lastUsed();
      expect(first).toBeInstanceOf(Date);
      // Used again within the minute: no write.
      await tokens.authenticate(secret);
      await tokens.authenticate(secret);
      expect(await lastUsed()).toEqual(first);
      // A minute later it is written again.
      await database.db
        .update(apiToken)
        .set({ lastUsedAt: sql`now() - interval '2 minutes'` })
        .where(eq(apiToken.id, token.id));
      await tokens.authenticate(secret);
      const second = await lastUsed();
      expect(second?.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it('shows in the list', async () => {
      const { browser, make } = await person();
      const { secret } = await make('read');
      await http().get('/api/auth/me').set(bearer(secret));
      const list = apiTokenListSchema.parse((await http().get('/api/tokens').set(browser)).body);
      expect(list.tokens[0]?.lastUsedAt).not.toBeNull();
    });

    it('does not write for a revoked token that raced the update', async () => {
      const { userId, make } = await person();
      const { token, secret } = await make('read');
      await database.db.update(apiToken).set({ revokedAt: sql`now()` }).where(eq(apiToken.id, token.id));
      expect(await tokens.authenticate(secret)).toBeNull();
      const [row] = await database.db.select().from(apiToken).where(eq(apiToken.userId, userId));
      expect(row?.lastUsedAt).toBeNull();
    });
  });

  describe('logs and the contract', () => {
    it('log a token being made and revoked by id, and never the secret or the hash', async () => {
      const lines: string[] = [];
      const record = (...args: unknown[]) => void lines.push(JSON.stringify(args));
      vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(record);
      const { userId, browser, make } = await person();
      const { token, secret } = await make('read_write');
      await http().get('/api/auth/me').set(bearer(secret));
      await http().get('/api/auth/me').set(bearer(createApiTokenSecret()));
      await http().delete(`/api/tokens/${token.id}`).set(browser);

      const output = lines.join('\n');
      expect(output).toContain('api_token_created');
      expect(output).toContain('api_token_revoked');
      expect(output).toContain(token.id);
      expect(output).toContain(userId);
      expect(output).not.toContain(secret);
      expect(output).not.toContain(hashApiToken(secret).toString('hex'));
      expect(output).not.toContain(hashApiToken(secret).toString('base64'));
      expect(output).not.toMatch(/tq_[\w-]{43}/);
    });

    it('has no token, hash or example secret in the OpenAPI contract', () => {
      const contract = JSON.stringify(openApiDocument(app));
      expect(contract).toContain('/api/tokens');
      expect(contract).not.toMatch(/tq_[\w-]{20,}/);
    });
  });
});
