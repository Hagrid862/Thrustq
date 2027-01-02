import 'reflect-metadata';
import { type ExecutionContext, ForbiddenException, type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, currentUserSchema, SYNC_PROTOCOL_VERSION, signOutResultSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { SessionService } from '../auth/session.service.js';
import { SessionCookie } from '../auth/session-cookie.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { transaction } from '../database/database.js';
import { session } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, createWorkspaceMember } from '../test/factories.js';
import { ActorResolver, SessionActorResolver, TEST_USER_HEADER } from './actor-resolver.js';
import { OriginGuard } from './origin.guard.js';

const APP = 'https://thrustq.example.test';

let counter = 0;
const uuid7 = () => `0193f200-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

const contextOf = (method: string, headers: Record<string, string>) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ method, headers }) }) }) as unknown as ExecutionContext;

describe('the Origin check', () => {
  const guard = new OriginGuard({ PUBLIC_APP_URL: APP });
  const passes = (method: string, headers: Record<string, string>) => {
    try {
      return guard.canActivate(contextOf(method, headers));
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  };

  it('lets a request from the app through', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(passes(method, { origin: APP })).toBe(true);
  });

  it.each([
    ['a foreign origin', 'https://evil.test'],
    ['a look-alike that starts with the origin', `${APP}.evil.test`],
    ['a look-alike with userinfo', 'https://thrustq.example.test@evil.test'],
    ['null', 'null'],
    ['another scheme', 'http://thrustq.example.test'],
    ['another port', 'https://thrustq.example.test:8443'],
    ['a subdomain', 'https://www.thrustq.example.test'],
    ['a trailing slash', `${APP}/`],
    ['another case', 'https://Thrustq.example.test'],
    ['an empty value', ''],
  ])('refuses %s on a request that changes data', (_name, origin) => {
    expect(passes('POST', { origin })).toBe(false);
    expect(passes('DELETE', { origin })).toBe(false);
  });

  it('leaves GET, HEAD and OPTIONS alone, whatever the origin', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(passes(method, { origin: 'https://evil.test' })).toBe(true);
  });

  it('without an Origin, refuses a Referer or Sec-Fetch-Site from elsewhere', () => {
    expect(passes('POST', { referer: 'https://evil.test/page' })).toBe(false);
    expect(passes('POST', { referer: `${APP}.evil.test/page` })).toBe(false);
    expect(passes('POST', { referer: 'not a url' })).toBe(false);
    expect(passes('POST', { 'sec-fetch-site': 'cross-site' })).toBe(false);
    expect(passes('POST', { 'sec-fetch-site': 'same-site' })).toBe(false);
    expect(passes('POST', { 'sec-fetch-site': 'none' })).toBe(false);
    expect(passes('POST', { referer: `${APP}/issues`, 'sec-fetch-site': 'cross-site' })).toBe(false);
  });

  it('without an Origin, lets same-origin signals and a client outside a browser through', () => {
    expect(passes('POST', { referer: `${APP}/issues?x=1` })).toBe(true);
    expect(passes('POST', { 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(passes('POST', {})).toBe(true);
  });

  it('compares with the origin of PUBLIC_APP_URL', () => {
    const local = new OriginGuard({ PUBLIC_APP_URL: 'http://localhost:3000' });
    expect(local.canActivate(contextOf('POST', { origin: 'http://localhost:3000' }))).toBe(true);
    expect(() => local.canActivate(contextOf('POST', { origin: 'http://127.0.0.1:3000' }))).toThrow(ForbiddenException);
  });
});

/** Every route the contract has that works without a session. Adding a public route means adding it here. */
const PUBLIC_ROUTES = [
  'GET /api/health',
  'POST /api/auth/sign-in',
  'POST /api/auth/sign-in/confirm',
  'POST /api/auth/sign-in/link',
  'POST /api/auth/sign-out',
  // The delivery's signature is the proof (docs/guides/github.md).
  'POST /api/integrations/github/{integrationId}/webhook',
  // GitHub's signature is the proof (docs/guides/github-app.md).
  'POST /api/integrations/github-app/{workspaceId}/webhook',
  // GitLab's secret token is the proof (docs/guides/github.md#gitlab).
  'POST /api/integrations/gitlab/{integrationId}/webhook',
  // Sentry's signature is the proof (docs/guides/sentry.md).
  'POST /api/integrations/sentry/{integrationId}/webhook',
  'POST /api/invitations/lookup',
  'POST /api/notifications/unsubscribe',
];

describe.runIf(hasTestDatabase)('sessions on the API', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let sessions: SessionService;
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
      .useClass(SessionActorResolver)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    sessions = app.get(SessionService);
    cookieName = app.get(SessionCookie).name;
  });

  afterAll(() => app?.close());
  afterEach(() => vi.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const signIn = (userId: string) => transaction(database.db, (tx) => sessions.create(tx, userId, 'vitest'));
  const cookie = (token: string) => `${cookieName}=${token}`;
  const me = (token?: string) => {
    const call = http().get('/api/auth/me');
    return token ? call.set('Cookie', cookie(token)) : call;
  };
  const push = (workspaceId: string, headers: Record<string, string>) =>
    http()
      .post('/api/sync/push')
      .set(headers)
      .send({
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: workspaceId,
        client_id: uuid7(),
        // Any mutation: this checks who may push, not what it does.
        mutations: [
          { mutation_id: uuid7(), name: 'label.create', args: { id: uuid7(), name: 'bug', color: 'orange' } },
        ],
      });
  const setCookies = (response: request.Response): string[] => {
    const value = response.headers['set-cookie'] as unknown;
    return Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  };
  const expectUnauthorized = (response: request.Response) => {
    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body)).toMatchObject({ code: 'unauthorized', message: 'Sign in to continue' });
  };

  it('answers 401 on every route of the contract that is not public, without a session', async () => {
    const document = openApiDocument(app);
    const routes = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item)
        .filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
        .map((method) => ({ method, path })),
    );
    const publicRoutes = routes.filter(({ method, path }) => PUBLIC_ROUTES.includes(`${method.toUpperCase()} ${path}`));
    expect(publicRoutes.map(({ method, path }) => `${method.toUpperCase()} ${path}`).sort()).toEqual(
      [...PUBLIC_ROUTES].sort(),
    );
    const guarded = routes.filter((route) => !publicRoutes.includes(route));
    expect(guarded.length).toBeGreaterThan(0);
    const garbage = cookie('a'.repeat(43));
    for (const { method, path } of guarded) {
      const url = path.replace(/\{[^}]+\}/g, '0193f100-0000-7000-8000-0000000000ff');
      for (const headers of [{}, { Cookie: garbage }, { Cookie: `${cookieName}=` }]) {
        const response = await http()
          [method as 'get'](url)
          .set({ Origin: APP, ...headers })
          .send(method === 'get' ? undefined : {});
        expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401);
        expectUnauthorized(response);
      }
    }
  });

  it('ignores the test header: the app knows only the cookie', async () => {
    const member = await createWorkspaceMember(database.db);
    expectUnauthorized(await push(member.workspaceId, { [TEST_USER_HEADER]: member.userId }));
    expectUnauthorized(await me().set(TEST_USER_HEADER, member.userId));
  });

  it('answers the same 401 for no, unknown, expired and revoked sessions', async () => {
    const person = await createUser(database.db);
    const expired = await signIn(person.id);
    await database.db
      .update(session)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(session.userId, person.id));
    const revoked = await signIn(person.id);
    await http()
      .post('/api/auth/sign-out')
      .set({ Origin: APP, Cookie: cookie(revoked.token) })
      .expect(200);
    const bodies = [];
    for (const token of [undefined, 'a'.repeat(43), 'not-a-token', expired.token, revoked.token]) {
      const response = await me(token);
      expectUnauthorized(response);
      expect(setCookies(response)).toEqual([]);
      const { requestId: _, ...body } = response.body as Record<string, unknown>;
      bodies.push(body);
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
  });

  it('says who is signed in, with the workspace and role, and is never cached', async () => {
    const member = await createWorkspaceMember(database.db, { role: 'owner' });
    const { token } = await signIn(member.userId);
    const response = await me(token).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const current = currentUserSchema.parse(response.body);
    expect(current.user.id).toBe(member.userId);
    expect(current.workspace).toMatchObject({ id: member.workspaceId, role: 'owner' });
    // Not extended within the hour, so no cookie is sent.
    expect(setCookies(response)).toEqual([]);
  });

  it('answers a null workspace before the person has one, and leaves out a workspace they left', async () => {
    const person = await createUser(database.db, { email: 'nobody-yet@example.test' });
    const { token } = await signIn(person.id);
    expect(currentUserSchema.parse((await me(token).expect(200)).body)).toEqual({
      user: { id: person.id, email: 'nobody-yet@example.test', name: person.name },
      workspace: null,
      workspaces: [],
      // Other tests of this file made workspaces, so this person is not the first user.
      canCreateWorkspace: false,
    });
    const former = await createWorkspaceMember(database.db, { removedAt: new Date() });
    const formerSession = await signIn(former.userId);
    expect(currentUserSchema.parse((await me(formerSession.token).expect(200)).body).workspace).toBeNull();
  });

  it('sends the cookie again, not cached, when a use extends the session', async () => {
    const person = await createUser(database.db);
    const { token } = await signIn(person.id);
    await database.db
      .update(session)
      .set({ lastUsedAt: sql`now() - interval '2 hours'`, expiresAt: sql`now() + interval '1 day'` })
      .where(eq(session.userId, person.id));
    const response = await me(token).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const [sent] = setCookies(response);
    expect(sent).toContain(`${cookieName}=${token}`);
    expect(sent).toMatch(/HttpOnly/i);
    expect(sent).toMatch(/SameSite=Lax/i);
    const expires = new Date(/Expires=([^;]+)/i.exec(sent ?? '')?.[1] ?? 0).getTime();
    expect(expires).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000);
  });

  it('ends a session 90 days after it was created, however recently it was used', async () => {
    const person = await createUser(database.db);
    const { token } = await signIn(person.id);
    // Used a minute ago and valid for 30 more days, but created 91 days ago.
    await database.db
      .update(session)
      .set({
        createdAt: sql`now() - interval '91 days'`,
        lastUsedAt: sql`now() - interval '1 minute'`,
        expiresAt: sql`now() + interval '30 days'`,
      })
      .where(eq(session.userId, person.id));
    const response = await me(token);
    expectUnauthorized(response);
    expect(setCookies(response)).toEqual([]);
    // The same 401 as for an expired session, and the session was not revived by the attempt.
    const [row] = await database.db.select().from(session).where(eq(session.userId, person.id));
    expect(row?.lastUsedAt.getTime()).toBeLessThan(Date.now() - 30_000);
  });

  it('keeps a session of 89 days, and never extends it past day 90', async () => {
    const person = await createUser(database.db);
    const { token } = await signIn(person.id);
    await database.db
      .update(session)
      .set({
        createdAt: sql`now() - interval '89 days'`,
        lastUsedAt: sql`now() - interval '2 hours'`,
        expiresAt: sql`now() + interval '1 day'`,
      })
      .where(eq(session.userId, person.id));
    const response = await me(token).expect(200);
    const [sent] = setCookies(response);
    const expires = new Date(/Expires=([^;]+)/i.exec(sent ?? '')?.[1] ?? 0).getTime();
    // About one more day, not 30: the end is 90 days after creation.
    expect(expires).toBeGreaterThan(Date.now() + 23 * 3600 * 1000);
    expect(expires).toBeLessThan(Date.now() + 25 * 3600 * 1000);
    const [row] = await database.db.select().from(session).where(eq(session.userId, person.id));
    const end = (row?.createdAt.getTime() ?? 0) + 90 * 24 * 3600 * 1000;
    expect(row?.expiresAt.getTime()).toBeLessThanOrEqual(end + 1000);
    // A session made today is still extended by the full 30 days (the test above this block).
  });

  it('lets a signed-in person push from the app, and refuses a push from a foreign origin', async () => {
    const member = await createWorkspaceMember(database.db);
    const { token } = await signIn(member.userId);
    const ok = await push(member.workspaceId, { Origin: APP, Cookie: cookie(token) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    for (const origin of ['https://evil.test', `${APP}.evil.test`, 'null']) {
      const refused = await push(member.workspaceId, { Origin: origin, Cookie: cookie(token) });
      expect(refused.status, origin).toBe(403);
      expect(apiErrorSchema.parse(refused.body).code).toBe('forbidden');
    }
  });

  it('refuses sign-in, confirmation and sign-out from a foreign origin before anything happens', async () => {
    const person = await createUser(database.db);
    const { token } = await signIn(person.id);
    for (const [path, body] of [
      ['/api/auth/sign-in', { email: 'someone@example.test' }],
      ['/api/auth/sign-in/confirm', { email: 'someone@example.test', code: '123456' }],
      ['/api/auth/sign-out', {}],
    ] as const) {
      const response = await http()
        .post(path)
        .set({ Origin: 'https://evil.test', Cookie: cookie(token) })
        .send(body);
      expect(response.status, path).toBe(403);
      expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
      expect(setCookies(response)).toEqual([]);
    }
    // The foreign sign-out ended nothing.
    await me(token).expect(200);
  });

  it('signs out: the old cookie no longer works anywhere, and the cookie is cleared', async () => {
    const member = await createWorkspaceMember(database.db);
    const { token } = await signIn(member.userId);
    const other = await signIn(member.userId);
    await me(token).expect(200);

    const response = await http()
      .post('/api/auth/sign-out')
      .set({ Origin: APP, Cookie: cookie(token) })
      .expect(200);
    expect(signOutResultSchema.parse(response.body)).toEqual({ status: 'signed_out' });
    expect(response.headers['cache-control']).toBe('no-store');
    const [cleared] = setCookies(response);
    expect(cleared).toMatch(new RegExp(`^${cookieName}=;`));
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);

    expectUnauthorized(await me(token));
    expectUnauthorized(await push(member.workspaceId, { Origin: APP, Cookie: cookie(token) }));
    // Only that session: the person's other session goes on.
    await me(other.token).expect(200);
  });

  it('signs out idempotently: without a session, with an unknown one, or twice', async () => {
    const person = await createUser(database.db);
    const { token } = await signIn(person.id);
    for (const headers of [
      {},
      { Cookie: cookie('a'.repeat(43)) },
      { Cookie: cookie(token) },
      { Cookie: cookie(token) },
    ]) {
      const response = await http()
        .post('/api/auth/sign-out')
        .set({ Origin: APP, ...headers })
        .expect(200);
      expect(signOutResultSchema.parse(response.body)).toEqual({ status: 'signed_out' });
      expect(setCookies(response)[0]).toMatch(new RegExp(`^${cookieName}=;`));
    }
  });

  it('logs no session token, cookie or email', async () => {
    const lines: unknown[] = [];
    for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void lines.push(args));
    }
    const person = await createUser(database.db, { email: 'logged-nowhere@example.test' });
    const { token } = await signIn(person.id);
    await database.db
      .update(session)
      .set({ lastUsedAt: sql`now() - interval '2 hours'` })
      .where(eq(session.userId, person.id));
    await me(token).expect(200);
    await me('b'.repeat(43)).expect(401);
    await http()
      .post('/api/auth/sign-out')
      .set({ Origin: APP, Cookie: cookie(token) })
      .expect(200);
    await http()
      .post('/api/auth/sign-out')
      .set({ Origin: 'https://evil.test', Cookie: cookie(token) })
      .expect(403);
    await vi.waitFor(() => expect(lines.length).toBeGreaterThanOrEqual(4));
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain('b'.repeat(43));
    expect(logged).not.toContain(cookieName);
    expect(logged).not.toContain('logged-nowhere');
  });
});
