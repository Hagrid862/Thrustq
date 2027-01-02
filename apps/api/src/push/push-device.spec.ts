import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ApiTokenScope, PUSH_DEVICES_PER_PERSON, type PushDevicePlatform } from '@thrustq/shared';
import { eq, isNull } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { ApiTokenService } from '../auth/api-token.service.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { apiToken, notification, pushDevice, workspaceMember } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createNotification, createWorkspaceMember } from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import {
  NATIVE_PUSH,
  type NativeDevice,
  type NativeMessage,
  type NativePush,
  type NativeResult,
} from './native-push.js';
import { PushDelivery } from './push-delivery.js';

const environment = {
  NODE_ENV: 'test',
  PUBLIC_APP_URL: 'https://app.thrustq.test',
  SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
};

describe.runIf(hasTestDatabase)('push to the mobile app', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;
  let sent: { device: NativeDevice; message: NativeMessage }[];
  let answer: NativeResult;
  const platforms: PushDevicePlatform[] = [];

  const recorder: NativePush = {
    platforms,
    open: () => ({
      send: async (device, message) => {
        sent.push({ device, message });
        return answer;
      },
      close: () => undefined,
    }),
  };

  beforeAll(async () => {
    fixture = await createLeakFixture(database.db);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(loadConfig({ ...environment, DATABASE_URL: database.url }))
      .overrideProvider(NATIVE_PUSH)
      .useValue(recorder)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });
  afterAll(() => app?.close());

  beforeEach(async () => {
    sent = [];
    answer = { outcome: 'sent' };
    platforms.splice(0, platforms.length, 'ios', 'android');
    await database.db.delete(notification);
    await database.db.delete(pushDevice);
    await database.db.delete(apiToken);
  });

  const ana = () => fixture.viewers.teamMember.actor.userId;
  const owner = () => fixture.viewers.owner.actor.userId;
  const http = () => request(app.getHttpServer());

  /** The app of `userId`, signed in with an API token of its own. */
  async function signedIn(userId: string, scope: ApiTokenScope = 'read_write', workspaceId = fixture.workspace.id) {
    const { secret, token } = await app
      .get(ApiTokenService)
      .create(userId, { name: 'phone', scope, expiresInDays: 30 }, workspaceId);
    const bearer = `Bearer ${secret}`;
    return {
      tokenId: token.id,
      config: () => http().get('/api/push/devices/config').set('Authorization', bearer),
      put: (body: object) => http().put('/api/push/devices').set('Authorization', bearer).send(body),
      remove: (body: object) => http().delete('/api/push/devices').set('Authorization', bearer).send(body),
    };
  }
  const android = (name: string) => ({ platform: 'android', token: `device-token-${name}` });
  async function register(userId: string, name: string) {
    const client = await signedIn(userId);
    expect((await client.put(android(name))).status).toBe(200);
    return client;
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
  const rows = () => database.db.select().from(pushDevice);

  describe('the routes', () => {
    it('says which platforms the server can push to', async () => {
      const client = await signedIn(ana(), 'read');
      expect((await client.config()).body).toEqual({ ios: true, android: true });
      platforms.splice(0);
      expect((await client.config()).body).toEqual({ ios: false, android: false });
      expect((await http().get('/api/push/devices/config')).status).toBe(401);
    });

    it('keeps one row per device, with the token and the APNs gateway it came with', async () => {
      const client = await signedIn(ana());
      const ios = { platform: 'ios', token: 'ab'.repeat(32), environment: 'development' };
      expect((await client.put(ios)).body).toEqual({ status: 'registered' });
      await client.put({ ...ios, environment: 'production' });
      expect(await rows()).toMatchObject([
        { userId: ana(), apiTokenId: client.tokenId, platform: 'ios', apnsEnvironment: 'production' },
      ]);
      await (await signedIn(owner())).put(ios);
      expect(await rows()).toMatchObject([{ userId: owner() }]);
    });

    it('refuses a platform without keys, a read token, a session and what is no token', async () => {
      const client = await signedIn(ana());
      for (const body of [
        { platform: 'ios', token: '../../3/device/x', environment: 'development' },
        { platform: 'ios', token: 'ab'.repeat(32) },
        { platform: 'android', token: 'short' },
        { platform: 'android', token: 'device-token-with a space' },
        { platform: 'web', token: 'device-token-web' },
        { ...android('x'), extra: true },
      ]) {
        expect((await client.put(body)).status, JSON.stringify(body)).toBe(400);
      }
      platforms.splice(0, platforms.length, 'ios');
      expect((await client.put(android('off'))).status).toBe(404);
      platforms.push('android');
      expect((await (await signedIn(ana(), 'read')).put(android('read'))).status).toBe(403);
      const session = await http()
        .put('/api/push/devices')
        .set('x-test-user-id', ana())
        .set('Origin', environment.PUBLIC_APP_URL)
        .send(android('session'));
      expect(session.status).toBe(403);
      expect(await rows()).toHaveLength(0);
    });

    it('removes only the person’s own, and answers the same either way', async () => {
      const client = await register(ana(), 'own');
      const body = { token: android('own').token };
      expect((await (await signedIn(owner())).remove(body)).body).toEqual({ status: 'removed' });
      expect(await rows()).toHaveLength(1);
      expect((await client.remove(body)).body).toEqual({ status: 'removed' });
      expect(await rows()).toHaveLength(0);
    });

    it('keeps the newest of a person’s devices', async () => {
      const client = await signedIn(ana());
      for (let n = 0; n <= PUSH_DEVICES_PER_PERSON; n++) await client.put(android(`many-${n}`));
      const tokens = (await rows()).map((row) => row.token);
      expect(tokens).toHaveLength(PUSH_DEVICES_PER_PERSON);
      expect(tokens).not.toContain(android('many-0').token);
    });
  });

  describe('delivery', () => {
    it('sends a new notification to the devices of its person, once, with the screen to open', async () => {
      await register(ana(), 'phone');
      await register(owner(), 'owner');
      const made = await note();
      expect(await run()).toBe(1);
      expect(sent).toMatchObject([
        {
          device: { platform: 'android', token: android('phone').token },
          message: {
            title: expect.stringContaining(fixture.public.issue.title),
            tag: `thrustq-${made.id}`,
            data: { workspace_id: fixture.workspace.id, path: expect.stringMatching(/^\/issues\/[A-Z]+-\d+$/) },
          },
        },
      ]);
      expect(await run()).toBe(0);
    });

    it('sends many at once as one, which opens the inbox', async () => {
      await register(ana(), 'busy');
      for (let n = 0; n < 4; n++) await note();
      expect(await run()).toBe(1);
      expect(sent[0]?.message).toMatchObject({ title: '4 new notifications', data: { path: '/inbox' } });
    });

    it('tells a device only about the workspace of its token', async () => {
      const second = await createWorkspaceMember(database.db, { userId: ana() });
      await (await signedIn(ana(), 'read_write', second.workspaceId)).put(android('elsewhere'));
      await note();
      expect(await run()).toBe(0);
      // Not claimed either: nothing of the other workspace was there to take it.
      expect(await unpushed()).toHaveLength(1);
      await database.db.delete(workspaceMember).where(eq(workspaceMember.id, second.id));
    });

    it('stops when the token it was registered with is revoked or expired', async () => {
      const client = await register(ana(), 'revoked');
      await app.get(ApiTokenService).revoke(ana(), client.tokenId);
      await note();
      expect(await run()).toBe(0);
      expect(sent).toEqual([]);
    });

    it('takes nothing for a platform whose keys are gone, and nothing at all without keys', async () => {
      await register(ana(), 'no-keys');
      await note();
      platforms.splice(0, platforms.length, 'ios');
      expect(await run()).toBe(0);
      platforms.splice(0);
      expect(await run()).toBe(0);
      expect(await unpushed()).toHaveLength(1);
      expect(sent).toEqual([]);
    });

    it('takes nothing made before the device was registered', async () => {
      await note({ createdAt: new Date(Date.now() - 60_000) });
      await register(ana(), 'late');
      expect(await run()).toBe(0);
    });

    it('removes a device the service says is gone, and keeps one that only failed', async () => {
      await register(ana(), 'maybe');
      answer = { outcome: 'failed', reason: 'INTERNAL' };
      await note();
      expect(await run()).toBe(0);
      expect(await rows()).toHaveLength(1);
      answer = { outcome: 'gone', reason: 'UNREGISTERED' };
      await note();
      await run();
      expect(await rows()).toHaveLength(0);
    });
  });
});
