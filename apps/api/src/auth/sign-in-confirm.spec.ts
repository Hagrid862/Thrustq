import 'reflect-metadata';
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, signInConfirmResultSchema, signInLinkResultSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { session, signInRequest, user } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase, type TestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { lastSignInEmail } from '../test/mail.js';
import { carryCounts } from '../test/rate-limit.js';
import { SessionService } from './session.service.js';

const appUrl = 'https://app.thrustq.test';
const allowlisted = 'allowed@example.test';
const cookieName = '__Host-thrustq_session';

async function startApp(database: TestDatabase, env: Record<string, string> = {}): Promise<INestApplication> {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: database.url,
    PUBLIC_APP_URL: appUrl,
    SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
    SIGN_IN_ALLOWLIST: allowlisted,
    // These tests are about the confirmation; the request's limits have their own file.
    SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
    SIGN_IN_EMAIL_LIMIT: '1000',
    SIGN_IN_IP_LIMIT: '1000',
    SIGN_IN_CONFIRM_IP_LIMIT: '1000',
    ...env,
  });
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(config)
    .compile();
  const app = configureApp(module.createNestApplication({ logger: false }));
  await app.init();
  return app;
}

/** Helpers bound to one app. */
function client(app: () => INestApplication) {
  const server = () => app().getHttpServer();
  const ask = (email: string, redirectPath?: string) =>
    request(server()).post('/api/auth/sign-in').send({ email, redirectPath }).expect(200, { status: 'email_sent' });
  return {
    confirm: (body: object, cookie?: string) => {
      const call = request(server()).post('/api/auth/sign-in/confirm');
      if (cookie) call.set('Cookie', cookie);
      return call.send(body);
    },
    /** Asks for an email to `email` and returns its link token and code. */
    async email(email: string, redirectPath?: string) {
      await ask(email, redirectPath);
      const { link, code } = lastSignInEmail(app(), email);
      return { token: new URL(link).hash.replace('#token=', ''), code };
    },
  };
}

/** The session cookie's `name=value` and attributes from a response. */
function sessionCookie(response: request.Response) {
  const header = ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((c) => c.startsWith(cookieName));
  if (!header) return undefined;
  const [pair = '', ...attributes] = header.split(';').map((part) => part.trim());
  return { pair, token: pair.slice(cookieName.length + 1), attributes };
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest();

describe.runIf(hasTestDatabase)('POST /api/auth/sign-in/confirm', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  const { confirm, email: emailFor } = client(() => app);
  const requestRow = async (email: string) =>
    (await database.db.select().from(signInRequest).where(eq(signInRequest.email, email)))[0];
  const sessionsOf = async (email: string) =>
    database.db
      .select({ id: session.id, tokenHash: session.tokenHash, revokedAt: session.revokedAt })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(eq(user.email, email));

  beforeAll(async () => {
    app = await startApp(database);
    // Not the first user: these tests are about the confirmation itself.
    await createUser(database.db, { email: 'member@example.test' });
  });

  afterAll(() => app.close());

  it('signs in with the link and sets the session cookie', async () => {
    const email = 'member@example.test';
    const { token } = await emailFor(email, '/invite/abc');

    const response = await confirm({ token }).expect(200);

    expect(signInConfirmResultSchema.parse(response.body)).toEqual({
      status: 'signed_in',
      redirectPath: '/invite/abc',
    });
    expect(response.headers['cache-control']).toBe('no-store');
    const cookie = sessionCookie(response);
    expect(cookie?.token).toMatch(/^[\w-]{43}$/);
    expect(cookie?.attributes).toEqual(expect.arrayContaining(['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']));
    expect(cookie?.attributes.some((a) => a.toLowerCase().startsWith('domain='))).toBe(false);
    const expires = new Date(cookie?.attributes.find((a) => a.startsWith('Expires='))?.slice(8) ?? 0);
    expect(expires.getTime() - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    expect(expires.getTime() - Date.now()).toBeLessThan(30.1 * 86_400_000);

    // Only the hash of the token is stored.
    const sessions = await sessionsOf(email);
    expect(sessions.map((s) => s.tokenHash)).toContainEqual(tokenHash(cookie?.token ?? ''));
    const dump = await database.db.execute(sql`select row_to_json(s)::text as row from session s`);
    expect(dump.rows.map((r) => String(r.row)).join('\n')).not.toContain(cookie?.token);
  });

  it('signs in with the code and the address, typed loosely', async () => {
    const email = 'member@example.test';
    const { code } = await emailFor(email);
    const response = await confirm({ email: ' Member@Example.TEST ', code: ` ${code.slice(0, 3)} ${code.slice(3)} ` });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'signed_in', redirectPath: null });
    expect(sessionCookie(response)).toBeDefined();
  });

  it('signs nobody in when the link is opened with GET', async () => {
    const email = 'member@example.test';
    const { token } = await emailFor(email);
    const before = (await sessionsOf(email)).length;

    for (const path of [`/api/auth/sign-in/confirm?token=${token}`, '/api/auth/sign-in/confirm']) {
      const response = await request(app.getHttpServer()).get(path).expect(404);
      expect(sessionCookie(response)).toBeUndefined();
    }

    expect((await requestRow(email))?.consumedAt).toBeNull();
    expect(await sessionsOf(email)).toHaveLength(before);
    // The POST still works afterwards.
    await confirm({ token }).expect(200, { status: 'signed_in', redirectPath: null });
  });

  describe('single use', () => {
    it('refuses a used link, and the code of the same email', async () => {
      const email = 'member@example.test';
      const { token, code } = await emailFor(email);
      await confirm({ token }).expect(200, { status: 'signed_in', redirectPath: null });

      for (const body of [{ token }, { email, code }]) {
        const response = await confirm(body).expect(200, { status: 'expired' });
        expect(sessionCookie(response)).toBeUndefined();
      }
    });

    it('refuses a used code, and the link of the same email', async () => {
      const email = 'member@example.test';
      const { token, code } = await emailFor(email);
      await confirm({ email, code }).expect(200, { status: 'signed_in', redirectPath: null });

      await confirm({ email, code }).expect(200, { status: 'expired' });
      await confirm({ token }).expect(200, { status: 'expired' });
    });

    it('refuses the link and the code of an email replaced by a newer one', async () => {
      const email = 'member@example.test';
      const first = await emailFor(email);
      const second = await emailFor(email);
      await confirm({ token: first.token }).expect(200, { status: 'expired' });
      if (first.code !== second.code) await confirm({ email, code: first.code }).expect(200, { status: 'wrong_code' });
      await confirm({ token: second.token }).expect(200, { status: 'signed_in', redirectPath: null });
    });
  });

  it('refuses an expired link and code', async () => {
    const email = 'member@example.test';
    const { token, code } = await emailFor(email);
    await database.db
      .update(signInRequest)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(signInRequest.email, email));

    await confirm({ token }).expect(200, { status: 'expired' });
    await confirm({ email, code }).expect(200, { status: 'expired' });
    expect((await requestRow(email))?.consumedAt).toBeNull();
  });

  it('answers expired for an address without a sign-in, the same as for a used one', async () => {
    await confirm({ email: 'nobody@example.test', code: '123456' }).expect(200, { status: 'expired' });
    await confirm({ token: 'a'.repeat(43) }).expect(200, { status: 'expired' });
  });

  describe('code attempts', () => {
    const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

    it('stops after 5 wrong codes, and then the right one and the link are refused', async () => {
      const email = 'member@example.test';
      const { token, code } = await emailFor(email);

      for (let attempt = 1; attempt <= 4; attempt++) {
        await confirm({ email, code: wrong(code) }).expect(200, { status: 'wrong_code' });
      }
      // The fifth wrong code uses the request up.
      await confirm({ email, code: wrong(code) }).expect(200, { status: 'expired' });
      expect((await requestRow(email))?.attempts).toBe(5);

      await confirm({ email, code }).expect(200, { status: 'expired' });
      await confirm({ token }).expect(200, { status: 'expired' });
    });

    it('counts only 5 wrong codes of a parallel burst', async () => {
      const email = 'member@example.test';
      const { code } = await emailFor(email);

      const responses = await Promise.all(Array.from({ length: 20 }, () => confirm({ email, code: wrong(code) })));

      const statuses = responses.map((r) => r.body.status);
      expect(statuses.filter((s) => s === 'wrong_code')).toHaveLength(4);
      expect(statuses.filter((s) => s === 'expired')).toHaveLength(16);
      expect((await requestRow(email))?.attempts).toBe(5);
      await confirm({ email, code }).expect(200, { status: 'expired' });
    });

    it('still signs in with the right code after 4 wrong ones', async () => {
      const email = 'member@example.test';
      const { code } = await emailFor(email);
      for (let attempt = 1; attempt <= 4; attempt++) {
        await confirm({ email, code: wrong(code) }).expect(200, { status: 'wrong_code' });
      }
      await confirm({ email, code }).expect(200, { status: 'signed_in', redirectPath: null });
    });
  });

  describe('wrong codes of one address in a day', () => {
    const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

    /** `count` wrong codes for `email`, five to each new email. */
    const guess = async (email: string, count: number) => {
      let code = '';
      for (let sent = 0; sent < count; sent++) {
        if (sent % 5 === 0) code = (await emailFor(email)).code;
        await confirm({ email, code: wrong(code) }).expect(200);
        // The window is a day: a run over midnight must not split the count.
        await carryCounts(database.db, { name: 'sign_in_code:email', windowSeconds: 86_400 });
      }
    };

    it('takes no code after 20, while the link of an email still signs in', async () => {
      const email = 'guessed@example.test';
      await createUser(database.db, { email });
      await guess(email, 20);

      const { token, code } = await emailFor(email);
      for (let attempt = 1; attempt <= 6; attempt++) {
        await confirm({ email, code: wrong(code) }).expect(200, { status: 'expired' });
      }
      await confirm({ email, code }).expect(200, { status: 'expired' });
      // Refused codes use nothing up, so they can't stop the link.
      expect((await requestRow(email))?.attempts).toBe(0);
      await confirm({ token }).expect(200, { status: 'signed_in', redirectPath: null });
    });

    it('still takes the right code after 19, and counts each address on its own', async () => {
      const email = 'clumsy@example.test';
      const other = 'careful@example.test';
      await createUser(database.db, { email });
      await createUser(database.db, { email: other });
      await guess(email, 19);

      const { code } = await emailFor(other);
      await confirm({ email: other, code }).expect(200, { status: 'signed_in', redirectPath: null });
      const own = await emailFor(email);
      await confirm({ email, code: own.code }).expect(200, { status: 'signed_in', redirectPath: null });
    });
  });

  it('creates one session from parallel attempts with one email, by link and by code', async () => {
    const email = 'member@example.test';
    const { token, code } = await emailFor(email);
    const before = (await sessionsOf(email)).length;

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) => confirm(i % 2 === 0 ? { token } : { email, code })),
    );

    const signedIn = responses.filter((r) => r.body.status === 'signed_in');
    expect(signedIn).toHaveLength(1);
    expect(responses.filter((r) => r.body.status === 'expired')).toHaveLength(9);
    expect(responses.filter((r) => sessionCookie(r))).toHaveLength(1);
    expect(await sessionsOf(email)).toHaveLength(before + 1);
  });

  it('creates the user at the first sign-in of an allowlisted address, once', async () => {
    const usersOf = () => database.db.select().from(user).where(eq(user.email, allowlisted));
    const { token } = await emailFor(allowlisted);
    expect(await usersOf()).toEqual([]);

    await confirm({ token }).expect(200, { status: 'signed_in', redirectPath: null });
    expect(await usersOf()).toHaveLength(1);

    const { code } = await emailFor(allowlisted);
    await confirm({ email: allowlisted, code }).expect(200, { status: 'signed_in', redirectPath: null });
    expect(await usersOf()).toHaveLength(1);
    expect(await sessionsOf(allowlisted)).toHaveLength(2);
  });

  it('replaces the session the browser already had', async () => {
    const email = 'member@example.test';
    const first = sessionCookie(await confirm({ token: (await emailFor(email)).token }).expect(200));
    const second = sessionCookie(await confirm({ token: (await emailFor(email)).token }, first?.pair).expect(200));
    expect(second?.token).not.toBe(first?.token);

    const sessions = app.get(SessionService);
    expect(await sessions.authenticate(first?.token)).toBeNull();
    expect(await sessions.authenticate(second?.token)).toMatchObject({ extended: false });
  });

  describe('a link opened in a browser signed in to another account', () => {
    const mine = 'member@example.test';
    const theirs = 'other-member@example.test';
    const look = (token: string, cookie?: string) => {
      const call = request(app.getHttpServer()).post('/api/auth/sign-in/link');
      if (cookie) call.set('Cookie', cookie);
      return call.send({ token });
    };
    /** A browser signed in as `mine`, and a link for `theirs`. */
    const setup = async () => {
      const cookie = sessionCookie(await confirm({ token: (await emailFor(mine)).token }).expect(200));
      const { token } = await emailFor(theirs);
      return { cookie: cookie?.pair ?? '', sessionToken: cookie?.token, token };
    };

    beforeAll(() => createUser(database.db, { email: theirs }));

    it('says whose the link is and which account the browser has, and changes nothing', async () => {
      const { cookie, sessionToken, token } = await setup();

      const response = await look(token, cookie).expect(200);

      expect(signInLinkResultSchema.parse(response.body)).toEqual({
        status: 'valid',
        email: theirs,
        signedInAs: mine,
      });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect((await requestRow(theirs))?.consumedAt).toBeNull();
      expect(await app.get(SessionService).authenticate(sessionToken)).not.toBeNull();
    });

    it('signs nobody in and uses nothing up unless the person chose to switch', async () => {
      const { cookie, sessionToken, token } = await setup();

      for (const body of [{ token }, { token, switchAccount: false }]) {
        const response = await confirm(body, cookie).expect(200);
        expect(signInConfirmResultSchema.parse(response.body)).toEqual({
          status: 'other_account',
          email: theirs,
          signedInAs: mine,
        });
        expect(sessionCookie(response)).toBeUndefined();
      }

      expect((await requestRow(theirs))?.consumedAt).toBeNull();
      expect(await app.get(SessionService).authenticate(sessionToken)).not.toBeNull();
    });

    it('switches when the person chose to, and ends the session it leaves', async () => {
      const { cookie, sessionToken, token } = await setup();

      const response = await confirm({ token, switchAccount: true }, cookie).expect(200);

      expect(response.body).toEqual({ status: 'signed_in', redirectPath: null });
      const sessions = app.get(SessionService);
      expect(await sessions.authenticate(sessionToken)).toBeNull();
      expect(await sessions.authenticate(sessionCookie(response)?.token)).not.toBeNull();
    });

    it('asks nothing without a session that works, or for the account the link is for', async () => {
      const { cookie, sessionToken, token } = await setup();
      const valid = { status: 'valid', email: theirs, signedInAs: null };
      await look(token).expect(200, valid);
      await look(token, `${cookieName}=${'a'.repeat(43)}`).expect(200, valid);
      await app.get(SessionService).signOut(sessionToken);
      await look(token, cookie).expect(200, valid);

      const own = sessionCookie(await confirm({ token }, cookie).expect(200));
      await look((await emailFor(theirs)).token, own?.pair).expect(200, valid);
    });

    it('answers expired for a link that was used, replaced or never sent', async () => {
      const { cookie, token } = await setup();
      const newer = (await emailFor(theirs)).token;
      for (const old of [token, 'a'.repeat(43)]) {
        await look(old, cookie).expect(200, { status: 'expired' });
        await confirm({ token: old }, cookie).expect(200, { status: 'expired' });
      }
      await confirm({ token: newer, switchAccount: true }, cookie).expect(200);
      await look(newer).expect(200, { status: 'expired' });
    });

    it('does not stand in the way of a code, whose address the person typed', async () => {
      const { cookie } = await setup();
      const { code } = await emailFor(theirs);
      await confirm({ email: theirs, code }, cookie).expect(200, { status: 'signed_in', redirectPath: null });
    });
  });

  it.each([
    {},
    { token: 'short' },
    { email: 'member@example.test', code: '123456', switchAccount: true },
    { email: 'member@example.test' },
    { email: 'member@example.test', code: '12345' },
    { email: 'member@example.test', code: 'abcdef' },
    { token: 'a'.repeat(43), email: 'member@example.test', code: '123456' },
  ])('answers 400 validation_failed to %j', async (body) => {
    const response = await confirm(body).expect(400);
    expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
  });

  it('has nothing to confirm for an invite-only address', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/sign-in')
      .send({ email: 'stranger@example.test' })
      .expect(200, { status: 'invite_only' });
    await confirm({ email: 'stranger@example.test', code: '000000' }).expect(200, { status: 'expired' });
  });
});

describe.runIf(hasTestDatabase)('sessions', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let sessions: SessionService;
  const { confirm, email: emailFor } = client(() => app);
  const email = 'member@example.test';

  beforeAll(async () => {
    app = await startApp(database);
    sessions = app.get(SessionService);
    await createUser(database.db, { email });
  });

  afterAll(() => app.close());

  const signIn = async () => {
    const response = await confirm({ token: (await emailFor(email)).token }).expect(200);
    const token = sessionCookie(response)?.token;
    if (!token) throw new Error('no session cookie');
    return token;
  };
  const rowOf = async (token: string) =>
    (
      await database.db
        .select()
        .from(session)
        .where(eq(session.tokenHash, tokenHash(token)))
    )[0];

  it('finds a valid session and its user', async () => {
    const token = await signIn();
    const [person] = await database.db.select().from(user).where(eq(user.email, email));
    expect(await sessions.authenticate(token)).toMatchObject({ userId: person?.id, extended: false });
  });

  it('refuses a revoked session', async () => {
    const token = await signIn();
    const found = await sessions.authenticate(token);
    await sessions.revoke(found?.sessionId ?? '');
    expect(await sessions.authenticate(token)).toBeNull();
  });

  it('refuses an expired session', async () => {
    const token = await signIn();
    await database.db
      .update(session)
      .set({ expiresAt: sql`now() - interval '1 second'`, lastUsedAt: sql`now() - interval '31 days'` })
      .where(eq(session.tokenHash, tokenHash(token)));
    expect(await sessions.authenticate(token)).toBeNull();
    // An expired session is not revived by the extension.
    expect((await rowOf(token))?.expiresAt.getTime()).toBeLessThan(Date.now());
  });

  it('refuses unknown and malformed tokens', async () => {
    for (const token of [undefined, '', 'x', 'a'.repeat(43), `${'a'.repeat(43)}=`]) {
      expect(await sessions.authenticate(token)).toBeNull();
    }
  });

  it('extends a session in use to 30 days, at most once an hour', async () => {
    const token = await signIn();
    await database.db
      .update(session)
      .set({ expiresAt: sql`now() + interval '1 day'`, lastUsedAt: sql`now() - interval '2 hours'` })
      .where(eq(session.tokenHash, tokenHash(token)));

    const extended = await sessions.authenticate(token);
    expect(extended?.extended).toBe(true);
    expect((extended?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(29.9 * 86_400_000);

    // Used again right away: nothing is written.
    expect(await sessions.authenticate(token)).toMatchObject({ extended: false, expiresAt: extended?.expiresAt });
  });
});

describe.runIf(hasTestDatabase)('the first user', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  const { confirm, email: emailFor } = client(() => app);

  beforeAll(async () => {
    app = await startApp(database);
  });

  afterAll(() => app.close());

  it('is exactly one of several people who asked while there was no user', async () => {
    const people = ['one@example.test', 'two@example.test', 'three@example.test', 'four@example.test'];
    // Every one of them gets an email: there is no user yet.
    const emails = [];
    for (const person of people) emails.push({ person, ...(await emailFor(person)) });

    const responses = await Promise.all(
      emails.map(({ person, token, code }, i) => confirm(i % 2 === 0 ? { token } : { email: person, code })),
    );

    const statuses = responses.map((r) => r.body.status).sort();
    expect(statuses).toEqual(['invite_only', 'invite_only', 'invite_only', 'signed_in']);
    expect(responses.filter((r) => sessionCookie(r))).toHaveLength(1);
    const users = await database.db.select().from(user);
    expect(users).toHaveLength(1);
    const winner = emails[responses.findIndex((r) => r.body.status === 'signed_in')]?.person;
    expect(users[0]?.email).toBe(winner);

    // The others' emails are used up, and asking again is invite-only now.
    const loser = people.find((person) => person !== winner) ?? '';
    await request(app.getHttpServer())
      .post('/api/auth/sign-in')
      .send({ email: loser })
      .expect(200, { status: 'invite_only' });
    // An allowlisted address may still join.
    await confirm({ token: (await emailFor(allowlisted)).token }).expect(200, {
      status: 'signed_in',
      redirectPath: null,
    });
  });
});

describe.runIf(hasTestDatabase)('confirmation rate limit', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database, { SIGN_IN_CONFIRM_IP_LIMIT: '3', TRUSTED_PROXY_HOPS: '1' });
  });

  afterAll(() => app.close());

  it('refuses confirmations from one IP over the limit with 429', async () => {
    const from = (ip: string) =>
      request(app.getHttpServer())
        .post('/api/auth/sign-in/confirm')
        .set('X-Forwarded-For', ip)
        .send({ email: 'person@example.test', code: '123456' });
    for (let i = 0; i < 3; i++) {
      await from('203.0.113.5').expect(200, { status: 'expired' });
      await carryCounts(database.db, { name: 'sign_in_confirm:ip', windowSeconds: 3600 });
    }

    const limited = await from('203.0.113.5').expect(429);
    expect(apiErrorSchema.parse(limited.body).code).toBe('rate_limited');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Another address is not affected.
    await from('203.0.113.6').expect(200, { status: 'expired' });
  });
});
