import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { revokeSessionResultSchema, userSessionListSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { session } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { SessionService } from './session.service.js';

// A person's own sessions (#700): the list, ending one and ending all. Every request here carries a real session
// cookie, so what an ended session can still do is checked through the guard the app runs.

const ORIGIN = 'https://app.thrustq.test';
const COOKIE = '__Host-thrustq_session';

describe.runIf(hasTestDatabase)('the sessions of a person', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());

  /** Signs `userId` in as a browser would be: the cookie header, and the session's id. */
  const signIn = async (userId: string, userAgent = 'Test browser') => {
    const created = await database.db.transaction((tx) => app.get(SessionService).create(tx, userId, userAgent));
    const [row] = await database.db
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId))
      .orderBy(sql`${session.createdAt} desc, ${session.id} desc`)
      .limit(1);
    if (!row) throw new Error('No session');
    return { id: row.id, cookie: `${COOKIE}=${created.token}`, token: created.token };
  };
  const list = async (cookie: string) => {
    const response = await http().get('/api/auth/sessions').set('Cookie', cookie);
    expect(response.status).toBe(200);
    return userSessionListSchema.parse(response.body).sessions;
  };
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const remove = (path: string, cookie: string) => http().delete(path).set('Cookie', cookie).set('Origin', ORIGIN);

  it('lists the open sessions of the person, this one first, and never a token or its hash', async () => {
    const { id: userId } = await createUser(database.db);
    const laptop = await signIn(userId, 'Laptop');
    const phone = await signIn(userId, 'Phone');
    const other = await signIn((await createUser(database.db)).id, 'Somebody else');

    const response = await http().get('/api/auth/sessions').set('Cookie', laptop.cookie);
    expect(response.headers['cache-control']).toBe('no-store');
    const sessions = userSessionListSchema.parse(response.body).sessions;
    expect(sessions.map((row) => [row.id, row.userAgent, row.current])).toEqual([
      [laptop.id, 'Laptop', true],
      [phone.id, 'Phone', false],
    ]);
    for (const secret of [laptop.token, phone.token, other.token, 'tokenHash', 'token_hash'])
      expect(response.text).not.toContain(secret);
    expect(response.text).not.toContain(other.id);
  });

  it('leaves out sessions that are revoked, expired or older than 90 days', async () => {
    const { id: userId } = await createUser(database.db);
    const current = await signIn(userId);
    const revoked = await signIn(userId);
    const expired = await signIn(userId);
    const old = await signIn(userId);
    await database.db.update(session).set({ revokedAt: sql`now()` }).where(eq(session.id, revoked.id));
    await database.db
      .update(session)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(session.id, expired.id));
    await database.db.update(session).set({ createdAt: sql`now() - interval '91 days'` }).where(eq(session.id, old.id));
    expect((await list(current.cookie)).map((row) => row.id)).toEqual([current.id]);
  });

  it('ends one session: its cookie no longer works, the others do, and ending it again is fine', async () => {
    const { id: userId } = await createUser(database.db);
    const here = await signIn(userId);
    const there = await signIn(userId);

    for (let time = 0; time < 2; time++) {
      const response = await remove(`/api/auth/sessions/${there.id}`, here.cookie);
      expect(response.status).toBe(200);
      expect(revokeSessionResultSchema.parse(response.body)).toEqual({ status: 'revoked', signedOut: false });
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    expect((await me(there.cookie)).status).toBe(401);
    expect((await me(here.cookie)).status).toBe(200);
  });

  it('says so and clears the cookie when the session ended is the request’s own', async () => {
    const here = await signIn((await createUser(database.db)).id);
    const response = await remove(`/api/auth/sessions/${here.id}`, here.cookie);
    expect(response.body).toEqual({ status: 'revoked', signedOut: true });
    expect(String(response.headers['set-cookie'])).toContain(`${COOKIE}=;`);
    expect((await me(here.cookie)).status).toBe(401);
  });

  it('answers 404 for another person’s session and leaves it working, as for one that does not exist', async () => {
    const mine = await signIn((await createUser(database.db)).id);
    const theirs = await signIn((await createUser(database.db)).id);
    for (const id of [theirs.id, '0193a000-0000-7000-8000-00000000dead']) {
      const response = await remove(`/api/auth/sessions/${id}`, mine.cookie);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'not_found' });
    }
    expect((await me(theirs.cookie)).status).toBe(200);
    expect((await remove('/api/auth/sessions/not-an-id', mine.cookie)).status).toBe(400);
  });

  it('signs out everywhere: every session of the person ends, and nobody else’s', async () => {
    const { id: userId } = await createUser(database.db);
    const here = await signIn(userId);
    const there = await signIn(userId);
    const somebody = await signIn((await createUser(database.db)).id);

    const response = await remove('/api/auth/sessions', here.cookie);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'signed_out' });
    expect(String(response.headers['set-cookie'])).toContain(`${COOKIE}=;`);
    for (const cookie of [here.cookie, there.cookie]) expect((await me(cookie)).status).toBe(401);
    expect((await me(somebody.cookie)).status).toBe(200);
  });

  it('refuses a request that is not signed in, or from another site', async () => {
    const here = await signIn((await createUser(database.db)).id);
    expect((await http().get('/api/auth/sessions')).status).toBe(401);
    expect((await http().delete('/api/auth/sessions').set('Origin', ORIGIN)).status).toBe(401);
    for (const path of ['/api/auth/sessions', `/api/auth/sessions/${here.id}`]) {
      const response = await http().delete(path).set('Cookie', here.cookie).set('Origin', 'https://evil.test');
      expect(response.status).toBe(403);
    }
    expect((await me(here.cookie)).status).toBe(200);
  });
});
