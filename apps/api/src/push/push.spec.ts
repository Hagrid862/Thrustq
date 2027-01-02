import 'reflect-metadata';
import { createDecipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PUSH_SUBSCRIPTIONS_PER_PERSON } from '@thrustq/shared';
import { eq, isNull } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { SessionService } from '../auth/session.service.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { Database } from '../database/database.js';
import {
  issue,
  notification,
  notificationPreference,
  pushSubscription,
  session,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createNotification,
  createNotificationPreference,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import type { SendRequest, SendResult } from '../webhook/webhook-sender.js';
import { NATIVE_PUSH } from './native-push.js';
import { createPushSender, PUSH_SEND, PushDelivery, type PushPayload } from './push-delivery.js';

const pair = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh;
};
const server = pair();
const VAPID = {
  VAPID_PUBLIC_KEY: server.getPublicKey('base64url'),
  VAPID_PRIVATE_KEY: server.getPrivateKey('base64url'),
};
const APP_URL = 'https://app.thrustq.test';
const environment = {
  NODE_ENV: 'test',
  PUBLIC_APP_URL: APP_URL,
  SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
};

/** A browser's side: its keys, and reading what was sent to it (RFC 8291, the other way round). */
function browser(name: string) {
  const ecdh = pair();
  const auth = randomBytes(16);
  const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
  return {
    subscription: {
      endpoint: `https://push.example.com/send/${name}`,
      keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') },
    },
    read(body: Buffer): PushPayload {
      const salt = body.subarray(0, 16);
      const theirs = body.subarray(21, 86);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), theirs, Buffer.from([1])]);
      const prk = hmac(salt, hmac(hmac(auth, ecdh.computeSecret(theirs)), info));
      const decipher = createDecipheriv(
        'aes-128-gcm',
        hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16),
        hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12),
      );
      decipher.setAuthTag(body.subarray(-16));
      const plain = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]);
      return JSON.parse(plain.subarray(0, -1).toString()) as PushPayload;
    },
  };
}

describe.runIf(hasTestDatabase)('web push', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;
  let sent: SendRequest[];
  let answer: SendResult;

  beforeAll(async () => {
    fixture = await createLeakFixture(database.db);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(loadConfig({ ...environment, ...VAPID, DATABASE_URL: database.url }))
      .overrideProvider(PUSH_SEND)
      .useValue(async (made: SendRequest) => {
        sent.push(made);
        return answer;
      })
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });
  afterAll(() => app?.close());

  beforeEach(async () => {
    sent = [];
    answer = { statusCode: 201, error: null, durationMs: 1 };
    await database.db.delete(notification);
    await database.db.delete(notificationPreference);
    await database.db.delete(pushSubscription);
    await database.db.delete(session);
  });

  const ana = () => fixture.viewers.teamMember.actor.userId;
  const owner = () => fixture.viewers.owner.actor.userId;
  const http = () => request(app.getHttpServer());

  /** A signed-in browser of `userId`: the real cookie, so the subscription belongs to a real session. */
  async function signedIn(userId: string) {
    const { token } = await database.db.transaction((tx) => app.get(SessionService).create(tx, userId, 'test'));
    const cookie = `__Host-thrustq_session=${token}`;
    return {
      put: (body: object) =>
        http().put('/api/push/subscriptions').set('Cookie', cookie).set('Origin', APP_URL).send(body),
      remove: (body: object) =>
        http().delete('/api/push/subscriptions').set('Cookie', cookie).set('Origin', APP_URL).send(body),
    };
  }
  async function subscribe(userId: string, name: string) {
    const device = browser(name);
    const response = await (await signedIn(userId)).put(device.subscription);
    expect(response.status).toBe(200);
    return device;
  }
  const note = (values: Parameters<typeof createNotification>[1] = {}) =>
    createNotification(database.db, {
      userId: ana(),
      actorId: owner(),
      issueId: fixture.public.issue.id,
      type: 'commented',
      ...values,
    });
  const run = () => app.get(PushDelivery).run(new Date());
  const unpushed = () => database.db.select().from(notification).where(isNull(notification.pushedAt));
  const rows = () => database.db.select().from(pushSubscription);

  describe('the routes', () => {
    it('gives the public key, never the private one', async () => {
      const response = await http().get('/api/push/config').set('x-test-user-id', ana());
      expect(response.body).toEqual({ public_key: VAPID.VAPID_PUBLIC_KEY });
      expect(response.text).not.toContain(VAPID.VAPID_PRIVATE_KEY);
      expect((await http().get('/api/push/config')).status).toBe(401);
    });

    it('keeps one row per browser, and passes a browser to whoever asked last', async () => {
      const device = browser('shared');
      const first = await signedIn(ana());
      expect((await first.put(device.subscription)).body).toEqual({ status: 'subscribed' });
      await first.put(device.subscription);
      expect(await rows()).toMatchObject([{ userId: ana(), endpoint: device.subscription.endpoint }]);
      await (await signedIn(owner())).put(device.subscription);
      expect(await rows()).toMatchObject([{ userId: owner() }]);
    });

    it('removes only the person’s own, and answers the same either way', async () => {
      const device = await subscribe(ana(), 'own');
      const body = { endpoint: device.subscription.endpoint };
      expect((await (await signedIn(owner())).remove(body)).body).toEqual({ status: 'unsubscribed' });
      expect(await rows()).toHaveLength(1);
      expect((await (await signedIn(ana())).remove(body)).body).toEqual({ status: 'unsubscribed' });
      expect(await rows()).toHaveLength(0);
    });

    it('keeps the newest of a person’s browsers', async () => {
      const here = await signedIn(ana());
      for (let n = 0; n <= PUSH_SUBSCRIPTIONS_PER_PERSON; n++) await here.put(browser(`many-${n}`).subscription);
      const endpoints = (await rows()).map((row) => row.endpoint);
      expect(endpoints).toHaveLength(PUSH_SUBSCRIPTIONS_PER_PERSON);
      expect(endpoints).not.toContain('https://push.example.com/send/many-0');
    });

    it('makes room from browsers whose session ended before one that still works', async () => {
      await subscribe(ana(), 'working');
      for (let n = 1; n < PUSH_SUBSCRIPTIONS_PER_PERSON; n++) await subscribe(ana(), `ended-${n}`);
      await app.get(SessionService).revokeAll(ana());
      const here = await signedIn(ana());
      await here.put(browser('working').subscription);
      await here.put(browser('new').subscription);
      expect((await rows()).map((row) => row.endpoint).sort()).toEqual([
        'https://push.example.com/send/new',
        'https://push.example.com/send/working',
      ]);
    });

    it('refuses what it could not send to', async () => {
      const here = await signedIn(ana());
      const good = browser('bad').subscription;
      for (const body of [
        { ...good, endpoint: 'http://push.example.com/x' },
        { ...good, endpoint: 'https://user:secret@push.example.com/x' },
        { ...good, endpoint: 'not an address' },
        { ...good, keys: { ...good.keys, p256dh: `B${'A'.repeat(86)}` } },
        { ...good, keys: { ...good.keys, auth: 'short' } },
        { ...good, extra: true },
      ]) {
        expect((await here.put(body)).status, JSON.stringify(body)).toBe(400);
      }
      expect(await rows()).toHaveLength(0);
    });

    it('is for the web app’s session alone', async () => {
      const { subscription } = browser('none');
      expect((await http().put('/api/push/subscriptions').set('Origin', APP_URL).send(subscription)).status).toBe(401);
      const bearer = await http()
        .put('/api/push/subscriptions')
        .set('Authorization', 'Bearer thq_anything')
        .send(subscription);
      expect(bearer.status).toBe(403);
    });
  });

  describe('delivery', () => {
    it('sends a new notification to the browsers of its person, once, encrypted for each', async () => {
      const phone = await subscribe(ana(), 'phone');
      const laptop = await subscribe(ana(), 'laptop');
      await subscribe(owner(), 'owner');
      const made = await note();
      expect(await run()).toBe(2);
      expect(sent.map((r) => r.url).sort()).toEqual([laptop.subscription.endpoint, phone.subscription.endpoint]);
      const request_ = sent.find((r) => r.url === phone.subscription.endpoint);
      expect(request_?.headers.Authorization).toMatch(new RegExp(`^vapid t=.+, k=${VAPID.VAPID_PUBLIC_KEY}$`));
      expect(request_?.headers['Content-Encoding']).toBe('aes128gcm');
      expect(phone.read(request_?.body as Buffer)).toMatchObject({
        title: expect.stringContaining(fixture.public.issue.title),
        url: expect.stringMatching(/^\/[^/]+\/issue\/[A-Z]+-\d+$/),
        tag: `thrustq-${made.id}`,
      });
      expect(await run()).toBe(0);
      expect(sent).toHaveLength(2);
    });

    it('names the workspace to someone who is in more than one (#716)', async () => {
      const device = await subscribe(ana(), 'phone');
      await note();
      await run();
      const alone = device.read(sent[0]?.body as Buffer).body;
      const [open] = await database.db.select().from(workspace).where(eq(workspace.id, fixture.workspace.id));
      expect(alone).not.toContain(`${open?.name}: `);
      const second = await createWorkspaceMember(database.db, { userId: ana() });
      sent = [];
      await note();
      await run();
      expect(device.read(sent[0]?.body as Buffer).body).toBe(`${open?.name}: ${alone}`);
      await database.db.delete(workspaceMember).where(eq(workspaceMember.id, second.id));
    });

    it('leaves out what is read, snoozed, switched off, hidden, in the trash or old', async () => {
      await subscribe(ana(), 'quiet');
      await note({ readAt: new Date() });
      await note({ snoozedUntil: new Date(Date.now() + 60_000) });
      await note({ issueId: fixture.private.issue.id });
      await createNotificationPreference(database.db, {
        userId: ana(),
        workspaceId: fixture.workspace.id,
        type: 'mentioned',
        inApp: false,
        email: true,
      });
      await note({ type: 'mentioned' });
      const trashed = await createIssue(database.db, { projectId: fixture.public.project.id });
      await database.db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.id, trashed.id));
      await note({ issueId: trashed.id });
      expect(await run()).toBe(0);
      await note({ createdAt: new Date(Date.now() - 11 * 60_000) });
      expect(await run()).toBe(0);
      expect(sent).toEqual([]);
    });

    it('takes nothing for a person without push, and nothing made before they turned it on', async () => {
      await note({ createdAt: new Date(Date.now() - 60_000) });
      await run();
      expect(await unpushed()).toHaveLength(1);
      await subscribe(ana(), 'late');
      expect(await run()).toBe(0);
    });

    it('sends one message with their number for many at once', async () => {
      const device = await subscribe(ana(), 'busy');
      for (let n = 0; n < 4; n++) await note();
      expect(await run()).toBe(1);
      expect(device.read(sent[0]?.body as Buffer)).toMatchObject({
        title: '4 new notifications',
        url: expect.stringMatching(/^\/[^/]+\/inbox$/),
      });
    });

    it('stops when the session it was turned on in ends', async () => {
      await subscribe(ana(), 'gone');
      await app.get(SessionService).revokeAll(ana());
      await note();
      expect(await run()).toBe(0);
      expect(sent).toEqual([]);
    });

    it('removes a browser the push service says is gone, and keeps one that only failed', async () => {
      await subscribe(ana(), 'maybe');
      answer = { statusCode: 500, error: 'http_500', durationMs: 1 };
      await note();
      expect(await run()).toBe(0);
      expect(await rows()).toHaveLength(1);
      answer = { statusCode: 410, error: 'http_410', durationMs: 1 };
      await note();
      await run();
      expect(await rows()).toHaveLength(0);
    });

    it('gives back what a run had no time to try', async () => {
      await subscribe(ana(), 'later');
      await note();
      expect(await app.get(PushDelivery).run(new Date(), AbortSignal.abort())).toBe(0);
      expect(await unpushed()).toHaveLength(1);
      expect(await run()).toBe(1);
    });

    it('tries a push service that does not answer once in a run', async () => {
      for (let n = 0; n < PUSH_SUBSCRIPTIONS_PER_PERSON; n++) await subscribe(ana(), `silent-${n}`);
      answer = { statusCode: null, error: 'timeout', durationMs: 5000 };
      for (let n = 0; n < 3; n++) await note();
      await run();
      // Three messages for ten browsers: the third is never tried, once the answers for the first are in.
      expect(sent.length).toBeLessThanOrEqual(2 * PUSH_SUBSCRIPTIONS_PER_PERSON);
      expect(await unpushed()).toHaveLength(0);
    });

    it('does nothing without VAPID keys', async () => {
      await subscribe(ana(), 'off');
      await note();
      const off = new PushDelivery(
        app.get(Jobs),
        app.get(Database),
        { now: () => new Date() },
        null,
        app.get(PUSH_SEND),
        app.get(NATIVE_PUSH),
      );
      expect(await off.run()).toBe(0);
      expect(await unpushed()).toHaveLength(1);
      expect(sent).toEqual([]);
    });
  });
});

describe('the push sender', () => {
  const request_ = (url: string): SendRequest => ({ url, body: Buffer.from('x'), headers: {} });

  it('never connects to an address that is not public, whatever the browser said', async () => {
    const send = createPushSender(loadConfig(environment));
    for (const url of ['https://10.0.0.1/x', 'https://169.254.169.254/x', 'https://[fd12::1]/x']) {
      expect((await send(request_(url))).error, url).toBe('blocked:address_not_allowed');
    }
    expect((await send(request_('https://db.railway.internal/x'))).error).toBe('blocked:host_not_allowed');
  });
});
