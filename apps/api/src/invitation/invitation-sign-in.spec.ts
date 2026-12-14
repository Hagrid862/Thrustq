import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { signInRequestResultSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { invitation, signInRequest, user } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createInvitation, createUser } from '../test/factories.js';
import { lastSignInEmail, sentEmails } from '../test/mail.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';

// Sign-in eligibility (#96, D18): an invited address may ask for a sign-in email, and so may a request that carries
// the token of a pending link invitation. Everyone else still gets the invite-only answer, in the same shape.

describe.runIf(hasTestDatabase)('sign-in and invitations', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_EMAIL_LIMIT: '1000',
      SIGN_IN_IP_LIMIT: '1000',
      SIGN_IN_CONFIRM_IP_LIMIT: '1000',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    // Someone else is the first user, so the first-user rule doesn't let anyone in.
    await createUser(database.db, { email: 'first@example.test' });
  });

  afterAll(() => app?.close());

  let counter = 0;
  const address = () => `candidate-${++counter}@example.test`;
  const ask = (body: object) => request(app.getHttpServer()).post('/api/auth/sign-in').send(body);
  const confirm = (body: object) => request(app.getHttpServer()).post('/api/auth/sign-in/confirm').send(body);
  const sentTo = (email: string) => sentEmails(app).filter((message) => message.to === email).length;
  const tokenOf = (link: string) => new URL(link).hash.replace('#token=', '');
  const withLinkToken = async (overrides: Parameters<typeof createInvitation>[1] = {}) => {
    const token = createInvitationToken();
    const created = await createInvitation(database.db, {
      kind: 'link',
      tokenHash: hashInvitationToken(token),
      ...overrides,
    });
    return { token, created };
  };

  describe('an invited address', () => {
    it('that is not yet a user gets the sign-in email, and signs in as a new user', async () => {
      const email = address();
      await createInvitation(database.db, { email });
      expect(await database.db.select().from(user).where(eq(user.email, email))).toEqual([]);

      const response = await ask({ email }).expect(200);
      expect(signInRequestResultSchema.parse(response.body)).toEqual({ status: 'email_sent' });
      const { link } = lastSignInEmail(app, email);
      await confirm({ token: tokenOf(link) }).expect(200, { status: 'signed_in', redirectPath: null });
      expect(await database.db.select().from(user).where(eq(user.email, email))).toHaveLength(1);
    });

    it('gets the email even before the worker has made the invitation’s token', async () => {
      const email = address();
      const created = await createInvitation(database.db, { email });
      expect(created.tokenHash).toBeNull();
      await ask({ email }).expect(200, { status: 'email_sent' });
    });

    it('matches the address trimmed and lowercased', async () => {
      const email = address();
      await createInvitation(database.db, { email });
      await ask({ email: `  ${email.toUpperCase()} ` }).expect(200, { status: 'email_sent' });
    });

    it.each([
      ['revoked', { revokedAt: sql`now()` as never }],
      ['expired', { expiresAt: sql`now() - interval '1 second'` as never }],
      ['accepted', { acceptedAt: sql`now()` as never }],
    ])('gets the invite-only answer when the invitation is %s', async (_, overrides) => {
      const email = address();
      await createInvitation(database.db, { email, ...overrides });
      await ask({ email }).expect(200, { status: 'invite_only' });
      expect(sentTo(email)).toBe(0);
    });

    it('is refused at the confirmation when the invitation was revoked after the email was sent', async () => {
      const email = address();
      const created = await createInvitation(database.db, { email });
      await ask({ email }).expect(200, { status: 'email_sent' });
      await database.db.update(invitation).set({ revokedAt: sql`now()` }).where(eq(invitation.id, created.id));

      await confirm({ token: tokenOf(lastSignInEmail(app, email).link) }).expect(200, { status: 'invite_only' });
      expect(await database.db.select().from(user).where(eq(user.email, email))).toEqual([]);
    });

    it('is only for the invited address: another one gets the invite-only answer, in the same shape', async () => {
      await createInvitation(database.db, { email: address() });
      const stranger = address();
      const response = await ask({ email: stranger }).expect(200);
      expect(response.body).toEqual({ status: 'invite_only' });
      expect(sentTo(stranger)).toBe(0);
      expect(await database.db.select().from(signInRequest).where(eq(signInRequest.email, stranger))).toEqual([]);
    });
  });

  describe('a request that carries the token of a link invitation', () => {
    it('gets the email for any address, and the new person signs in with it', async () => {
      const { token, created } = await withLinkToken();
      const email = address();
      await ask({ email, invitationToken: token, redirectPath: `/invite#token=${token}` }).expect(200, {
        status: 'email_sent',
      });
      const [stored] = await database.db.select().from(signInRequest).where(eq(signInRequest.email, email));
      expect(stored?.invitationId).toBe(created.id);

      await confirm({ token: tokenOf(lastSignInEmail(app, email).link) }).expect(200, {
        status: 'signed_in',
        redirectPath: `/invite#token=${token}`,
      });
      expect(await database.db.select().from(user).where(eq(user.email, email))).toHaveLength(1);
    });

    it.each([
      ['unknown', async () => ({ token: createInvitationToken() })],
      ['revoked', () => withLinkToken({ revokedAt: sql`now()` as never })],
      ['expired', () => withLinkToken({ expiresAt: sql`now() - interval '1 second'` as never })],
      ['used', () => withLinkToken({ acceptedAt: sql`now()` as never })],
    ])('gets the invite-only answer when the token is %s', async (_, make) => {
      const { token } = await make();
      const email = address();
      const response = await ask({ email, invitationToken: token }).expect(200);
      expect(response.body).toEqual({ status: 'invite_only' });
      expect(sentTo(email)).toBe(0);
      expect(await database.db.select().from(signInRequest).where(eq(signInRequest.email, email))).toEqual([]);
    });

    it('does not take the token of an email invitation, which is only for its address', async () => {
      const token = createInvitationToken();
      await createInvitation(database.db, { email: address(), tokenHash: hashInvitationToken(token) });
      const email = address();
      await ask({ email, invitationToken: token }).expect(200, { status: 'invite_only' });
    });

    it('is refused at the confirmation when the link was revoked or used after the email was sent', async () => {
      for (const change of [{ revokedAt: sql`now()` }, { acceptedAt: sql`now()` }]) {
        const { token, created } = await withLinkToken();
        const email = address();
        await ask({ email, invitationToken: token }).expect(200, { status: 'email_sent' });
        await database.db.update(invitation).set(change).where(eq(invitation.id, created.id));
        await confirm({ token: tokenOf(lastSignInEmail(app, email).link) }).expect(200, { status: 'invite_only' });
        expect(await database.db.select().from(user).where(eq(user.email, email))).toEqual([]);
      }
    });

    it('is refused at the confirmation when the link expired in between', async () => {
      const { token, created } = await withLinkToken();
      const email = address();
      await ask({ email, invitationToken: token }).expect(200, { status: 'email_sent' });
      await database.db.execute(
        sql`update invitation set expires_at = now() - interval '1 second' where id = ${created.id}`,
      );
      await confirm({ token: tokenOf(lastSignInEmail(app, email).link) }).expect(200, { status: 'invite_only' });
    });

    it('stops letting people in once the invitation is deleted by the cleanup: the request forgets it', async () => {
      const { token, created } = await withLinkToken();
      const email = address();
      await ask({ email, invitationToken: token }).expect(200, { status: 'email_sent' });
      await database.db.delete(invitation).where(eq(invitation.id, created.id));
      const [stored] = await database.db.select().from(signInRequest).where(eq(signInRequest.email, email));
      expect(stored?.invitationId).toBeNull();
      await confirm({ token: tokenOf(lastSignInEmail(app, email).link) }).expect(200, { status: 'invite_only' });
    });

    it('answers the same for a token that is malformed as for an unknown address: a validation error', async () => {
      await ask({ email: address(), invitationToken: 'short' }).expect(400);
    });
  });
});
