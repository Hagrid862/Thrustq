import 'reflect-metadata';
import { createHash, createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, signInRequestResultSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { signInRequest } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { lastSignInEmail, sentEmails } from '../test/mail.js';
import { InvitedAddress, NoInvitations } from './invited-address.js';

const secret = 'test-only-sign-in-code-secret-0123456789';
const appUrl = 'https://app.thrustq.test';
const allowlisted = 'allowed@example.test';
const invited = 'invited@example.test';

describe.runIf(hasTestDatabase)('POST /api/auth/sign-in', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: appUrl,
      SIGN_IN_CODE_SECRET: secret,
      SIGN_IN_ALLOWLIST: ` ${allowlisted.toUpperCase()} ,other@example.test,`,
      // These tests are about what one request does; the limits have their own file (sign-in-limits.spec.ts).
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_EMAIL_LIMIT: '1000',
      SIGN_IN_IP_LIMIT: '1000',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      // Stands in for the invitations of #96.
      .overrideProvider(InvitedAddress)
      .useValue({ isInvited: async (_: unknown, email: string) => email === invited } satisfies InvitedAddress)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app.close());

  const ask = (body: object) => request(app.getHttpServer()).post('/api/auth/sign-in').send(body);
  const rowsFor = (email: string) => database.db.select().from(signInRequest).where(eq(signInRequest.email, email));
  const sentTo = (email: string) => sentEmails(app).filter((message) => message.to === email).length;

  // First, while there is no user at all.
  it('sends the first user ever an email', async () => {
    const response = await ask({ email: 'first@example.test' }).expect(200);
    expect(response.body).toEqual({ status: 'email_sent' });
    expect(lastSignInEmail(app, 'first@example.test').code).toMatch(/^\d{6}$/);
  });

  describe('once there are users', () => {
    beforeAll(async () => {
      await createUser(database.db, { email: 'member@example.test' });
    });

    it('sends an existing user an email, matching the address trimmed and lowercased', async () => {
      const response = await ask({ email: '  Member@Example.TEST ' }).expect(200);
      expect(response.body).toEqual({ status: 'email_sent' });
      expect(lastSignInEmail(app, 'member@example.test').link).toMatch(
        /^https:\/\/app\.thrustq\.test\/sign-in\/confirm#token=[\w-]{43}$/,
      );
      expect(await rowsFor('member@example.test')).toHaveLength(1);
    });

    it('sends an allowlisted address an email', async () => {
      await ask({ email: allowlisted }).expect(200, { status: 'email_sent' });
      expect(await rowsFor(allowlisted)).toHaveLength(1);
    });

    it('sends an invited address an email', async () => {
      await ask({ email: invited }).expect(200, { status: 'email_sent' });
      expect(await rowsFor(invited)).toHaveLength(1);
    });

    it('answers invite-only for anyone else, without an email or a row, in the same shape', async () => {
      const before = sentEmails(app).length;
      const response = await ask({ email: 'stranger@example.test' }).expect(200);
      expect(response.body).toEqual({ status: 'invite_only' });
      expect(signInRequestResultSchema.parse(response.body)).toEqual(response.body);
      expect(sentEmails(app).length).toBe(before);
      expect(await rowsFor('stranger@example.test')).toEqual([]);
    });

    it('stores only a hash of the token and an HMAC of the code', async () => {
      const email = 'member@example.test';
      await ask({ email }).expect(200);
      const { link, code } = lastSignInEmail(app, email);
      const token = new URL(link).hash.replace('#token=', '');

      const [row] = await rowsFor(email);
      expect(row?.tokenHash).toEqual(createHash('sha256').update(token).digest());
      expect(row?.codeHmac).toEqual(createHmac('sha256', secret).update(code).digest());

      // Nowhere in the table, in any encoding a column could hold it.
      const dump = await database.db.execute(sql`select row_to_json(r)::text as row from sign_in_request r`);
      const text = dump.rows.map((r) => String(r.row)).join('\n');
      for (const value of [token, code, Buffer.from(token).toString('hex'), Buffer.from(code).toString('hex')]) {
        expect(text).not.toContain(value);
      }
    });

    it('keeps the expiry, the attempts and the single use ready for the confirmation', async () => {
      await ask({ email: allowlisted, redirectPath: '/invite/abc?x=1' }).expect(200);
      const [row] = await rowsFor(allowlisted);
      expect(row).toMatchObject({ attempts: 0, consumedAt: null, redirectPath: '/invite/abc?x=1' });
      expect(row && row.expiresAt.getTime() - row.createdAt.getTime()).toBe(15 * 60 * 1000);
    });

    it('invalidates the previous request with a new one', async () => {
      const email = 'member@example.test';
      await ask({ email }).expect(200);
      const first = lastSignInEmail(app, email);
      await ask({ email }).expect(200);
      const second = lastSignInEmail(app, email);
      expect(second.link).not.toBe(first.link);

      const rows = await rowsFor(email);
      expect(rows).toHaveLength(1);
      const hashOf = (link: string) => createHash('sha256').update(new URL(link).hash.replace('#token=', '')).digest();
      expect(rows[0]?.tokenHash).toEqual(hashOf(second.link));
      expect(rows[0]?.tokenHash).not.toEqual(hashOf(first.link));
    });

    it('leaves exactly one request when several arrive at once', async () => {
      const email = 'member@example.test';
      const before = sentTo(email);
      await Promise.all(Array.from({ length: 5 }, () => ask({ email }).expect(200)));
      expect(sentTo(email) - before).toBe(5);
      expect(await rowsFor(email)).toHaveLength(1);
    });

    it('leaves requests of other addresses alone', async () => {
      await ask({ email: invited }).expect(200);
      await ask({ email: allowlisted }).expect(200);
      expect(await rowsFor(invited)).toHaveLength(1);
    });

    it.each([
      ['no email', {}],
      ['an invalid email', { email: 'not-an-address' }],
      ['an absolute redirect', { email: allowlisted, redirectPath: 'https://evil.test/' }],
      ['a protocol-relative redirect', { email: allowlisted, redirectPath: '//evil.test/' }],
      ['a backslash redirect', { email: allowlisted, redirectPath: '/\\evil.test' }],
    ])('refuses %s with the validation error', async (_, body) => {
      const response = await ask(body).expect(400);
      expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
    });
  });
});

describe('NoInvitations', () => {
  it('invites nobody until #96', async () => {
    expect(await new NoInvitations().isInvited()).toBe(false);
  });
});
