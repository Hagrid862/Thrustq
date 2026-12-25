import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  WEBHOOK_SECRET_PATTERN,
  WEBHOOK_URL_MAX_LENGTH,
  webhookListSchema,
  webhookSchema,
  webhookWithSecretSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, type Config, loadConfig } from '../config/config.js';
import { Database } from '../database/database.js';
import { webhook, webhookDelivery } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createTeam, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { WebhookService } from './webhook.service.js';
import { WebhookDelivery } from './webhook-delivery.service.js';
import { decryptWebhookSecret, deriveWebhookSecretKey } from './webhook-secret.js';

// #440 through the real endpoints: owners only, the secret shown once, the url rules, the team, the stored form.

const SIGN_IN_CODE_SECRET = 'test-only-sign-in-code-secret-0123456789';
const URL_OK = 'https://hooks.example.test/thrustq';
const key = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET });

describe.runIf(hasTestDatabase)('webhooks', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let config: Config;

  beforeAll(async () => {
    config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      JOBS_RUNNER: 'off',
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET,
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });
  afterAll(() => app?.close());
  afterEach(() => vi.restoreAllMocks());

  // A workspace with an owner, a member and a team, and another workspace with its own owner and team.
  async function setup() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const member = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const other = await createWorkspace(database.db);
    const otherOwner = (await createWorkspaceMember(database.db, { workspaceId: other.id, role: 'owner' })).userId;
    const otherTeam = await createTeam(database.db, { workspaceId: other.id });
    return { workspaceId, owner, member, team, otherWorkspaceId: other.id, otherOwner, otherTeam };
  }

  const http = () => request(app.getHttpServer());
  const as = (userId: string) => ({
    create: (body: object) => http().post('/api/webhooks').set(TEST_USER_HEADER, userId).send(body),
    list: () => http().get('/api/webhooks').set(TEST_USER_HEADER, userId),
    update: (id: string, body: object) => http().patch(`/api/webhooks/${id}`).set(TEST_USER_HEADER, userId).send(body),
    remove: (id: string) => http().delete(`/api/webhooks/${id}`).set(TEST_USER_HEADER, userId),
    rotate: (id: string) => http().post(`/api/webhooks/${id}/rotate-secret`).set(TEST_USER_HEADER, userId).send({}),
  });
  const row = async (id: string) => (await database.db.select().from(webhook).where(eq(webhook.id, id)))[0];
  /** Makes a webhook as `userId` and returns the parsed answer. */
  const make = async (userId: string, body: object = { url: URL_OK, events: ['issue.created'] }) => {
    const response = await as(userId).create(body);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return webhookWithSecretSchema.parse(response.body);
  };

  describe('a chat webhook (#707)', () => {
    const address = 'https://hooks.slack.test/services/T00/B00/zqSecretToken1234';

    it('never answers its address, and keeps it when the masked one is sent back', async () => {
      const w = await setup();
      const made = await make(w.owner, { url: address, events: ['issue.created'], format: 'slack' });
      expect(made.webhook).toMatchObject({
        url: expect.stringMatching(/^https:\/\/hooks\.slack\.test\/…1234 \([0-9a-f]{16}\)$/),
        format: 'slack',
        includePrivate: false,
      });
      const listed = await as(w.owner).list();
      expect(listed.text).not.toContain('zqSecretToken');

      const changed = await as(w.owner).update(made.webhook.id, { url: made.webhook.url, includePrivate: true });
      expect(changed.status, changed.text).toBe(200);
      expect(changed.text).not.toContain('zqSecretToken');
      expect(changed.body).toMatchObject({ includePrivate: true });
      expect((await row(made.webhook.id))?.url).toBe(address);

      // Another address with the same end reads differently, and the old masked one is not taken for an address.
      const other = `https://hooks.slack.test/services/T00/B11/other?x=1234`;
      const moved = await as(w.owner).update(made.webhook.id, { url: other });
      expect(moved.status, moved.text).toBe(200);
      expect(moved.body.url).not.toBe(made.webhook.url);
      expect((await as(w.owner).update(made.webhook.id, { url: made.webhook.url })).status).toBe(400);
      expect((await row(made.webhook.id))?.url).toBe(other);
    });

    it('does not take the choice of private projects for a JSON webhook', async () => {
      const w = await setup();
      const made = await make(w.owner, { url: URL_OK, events: ['issue.created'], includePrivate: true });
      expect(made.webhook).toMatchObject({ format: 'json', includePrivate: false, url: URL_OK });
      const changed = await as(w.owner).update(made.webhook.id, { includePrivate: true });
      expect(changed.body).toMatchObject({ includePrivate: false });
    });
  });

  describe('POST /api/webhooks', () => {
    it('makes a webhook for the workspace and returns its secret once', async () => {
      const w = await setup();
      const response = await as(w.owner).create({ url: URL_OK, events: ['issue.created', 'comment.deleted'] });
      expect(response.status).toBe(201);
      expect(response.headers['cache-control']).toBe('no-store');
      const { webhook: made, secret } = webhookWithSecretSchema.parse(response.body);
      expect(secret).toMatch(WEBHOOK_SECRET_PATTERN);
      expect(made).toMatchObject({
        url: URL_OK,
        events: ['issue.created', 'comment.deleted'],
        teamId: null,
        enabled: true,
        disabledReason: null,
        createdById: w.owner,
      });
      expect(Object.keys(response.body).sort()).toEqual(['secret', 'webhook']);
      expect(Object.keys(response.body.webhook).sort()).toEqual([
        'createdAt',
        'createdById',
        'disabledReason',
        'enabled',
        'events',
        'format',
        'id',
        'includePrivate',
        'signingKeySetById',
        'teamId',
        'updatedAt',
        'url',
        'urlSetById',
      ]);
    });

    it('stores the address in its parsed form, and refuses one that parses leniently', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner, {
        url: 'https://HOOKS.example.test:443/a/../b',
        events: ['issue.created'],
      });
      expect(made.url).toBe('https://hooks.example.test/b');
      expect((await row(made.id))?.url).toBe('https://hooks.example.test/b');
      for (const url of [
        ' https://hooks.example.test/x',
        'https://hooks.example.test/x\ny',
        'https://hooks.example.test\\@127.0.0.1/',
      ]) {
        const response = await as(w.owner).create({ url, events: ['issue.created'] });
        expect(response.status, JSON.stringify(url)).toBe(400);
      }
    });

    it('refuses an address that is longer than 2,048 characters once encoded, on create and on update', async () => {
      const w = await setup();
      const long = `https://hooks.example.test/${'ж'.repeat(600)}`;
      expect(long.length).toBeLessThan(2048);
      const response = await as(w.owner).create({ url: long, events: ['issue.created'] });
      expect(response.status, JSON.stringify(response.body)).toBe(400);
      const { webhook: made } = await make(w.owner);
      const patched = await as(w.owner).update(made.id, { url: long });
      expect(patched.status, JSON.stringify(patched.body)).toBe(400);
    });

    it('stores the secret encrypted only: the key derived from SIGN_IN_CODE_SECRET opens it, the row shows nothing', async () => {
      const w = await setup();
      const { webhook: made, secret } = await make(w.owner);
      const stored = await row(made.id);
      expect(stored?.workspaceId).toBe(w.workspaceId);
      expect(JSON.stringify(stored)).not.toContain(secret);
      expect(stored?.secretEncrypted.toString('latin1')).not.toContain(secret);
      expect(decryptWebhookSecret(key, made.id, stored?.secretEncrypted ?? Buffer.alloc(0))).toBe(secret);
      // Not with a rotated SIGN_IN_CODE_SECRET (P14).
      const rotated = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: `${SIGN_IN_CODE_SECRET}-rotated` });
      expect(decryptWebhookSecret(rotated, made.id, stored?.secretEncrypted ?? Buffer.alloc(0))).toBeNull();
    });

    it('makes a different secret for every webhook', async () => {
      const w = await setup();
      const first = await make(w.owner);
      const second = await make(w.owner);
      expect(first.secret).not.toBe(second.secret);
      expect(first.webhook.id).not.toBe(second.webhook.id);
    });

    it('can name a team of the workspace, and a team of another workspace is not found', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner, { url: URL_OK, events: ['issue.moved'], teamId: w.team.id });
      expect(made.teamId).toBe(w.team.id);
      const foreign = await as(w.owner).create({ url: URL_OK, events: ['issue.moved'], teamId: w.otherTeam.id });
      expect(foreign.status).toBe(404);
      expect(apiErrorSchema.parse(foreign.body).code).toBe('not_found');
      expect((await as(w.owner).create({ url: URL_OK, events: ['issue.moved'], teamId: null })).status).toBe(201);
    });

    it('refuses a bad body with 400 validation_failed and makes nothing', async () => {
      const w = await setup();
      const tooLong = `https://example.test/${'a'.repeat(WEBHOOK_URL_MAX_LENGTH)}`;
      const bodies: object[] = [
        {},
        { url: URL_OK },
        { url: URL_OK, events: [] },
        { url: URL_OK, events: ['issue.archived'] },
        { url: URL_OK, events: ['issue.created', 'issue.created'] },
        { url: URL_OK, events: ['issue.created'], teamId: 'not-a-uuid' },
        { url: URL_OK, events: ['issue.created'], secret: 'whsec_mine' },
        { url: URL_OK, events: ['issue.created'], enabled: false },
        { url: 'not a url', events: ['issue.created'] },
        { url: 42, events: ['issue.created'] },
        { url: tooLong, events: ['issue.created'] },
      ];
      for (const body of bodies) {
        const response = await as(w.owner).create(body);
        expect(response.status, JSON.stringify(body)).toBe(400);
        expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
      }
      expect((await as(w.owner).list()).body.webhooks).toEqual([]);
    });

    it('takes https, and http://localhost outside production; any other http address is refused on url', async () => {
      const w = await setup();
      expect((await as(w.owner).create({ url: 'http://localhost:4000/hook', events: ['issue.created'] })).status).toBe(
        201,
      );
      for (const url of ['http://example.test/hook', 'http://127.0.0.1/hook', 'ftp://example.test/hook']) {
        const response = await as(w.owner).create({ url, events: ['issue.created'] });
        expect(response.status, url).toBe(400);
        expect(apiErrorSchema.parse(response.body)).toMatchObject({
          code: 'validation_failed',
          issues: [{ path: ['url'] }],
        });
      }
      const exact = `https://example.test/${'a'.repeat(WEBHOOK_URL_MAX_LENGTH - 'https://example.test/'.length)}`;
      expect(exact).toHaveLength(WEBHOOK_URL_MAX_LENGTH);
      expect((await as(w.owner).create({ url: exact, events: ['issue.created'] })).status).toBe(201);
    });

    it('takes https only in production, http://localhost included', async () => {
      const w = await setup();
      const production = new WebhookService(
        app.get(Database),
        app.get(PermissionService),
        app.get(WebhookDelivery),
        key,
        { ...config, NODE_ENV: 'production' },
      );
      await expect(
        production.create(w.owner, { url: 'http://localhost:4000/hook', events: ['issue.created'] }),
      ).rejects.toMatchObject({
        issues: [{ path: ['url'], message: 'Must start with https://' }],
      });
      const made = await production.create(w.owner, { url: URL_OK, events: ['issue.created'] });
      expect(made.webhook.url).toBe(URL_OK);
      await expect(production.update(w.owner, made.webhook.id, { url: 'http://localhost/hook' })).rejects.toMatchObject(
        {
          issues: [{ path: ['url'] }],
        },
      );
    });
  });

  describe('GET /api/webhooks', () => {
    it('lists the workspace’s webhooks newest first, and never a secret', async () => {
      const w = await setup();
      const first = await make(w.owner, { url: 'https://one.example.test/', events: ['issue.created'] });
      const second = await make(w.owner, {
        url: 'https://two.example.test/',
        events: ['comment.created'],
        teamId: w.team.id,
      });
      await make(w.otherOwner, { url: 'https://other.example.test/', events: ['issue.created'] });
      const response = await as(w.owner).list();
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const { webhooks } = webhookListSchema.parse(response.body);
      expect(webhooks.map((entry) => entry.id)).toEqual([second.webhook.id, first.webhook.id]);
      for (const { secret } of [first, second]) expect(response.text).not.toContain(secret);
      expect(response.text).not.toMatch(/whsec_|secret/i);
      expect(response.text).not.toContain('other.example.test');
    });

    it('is an empty list for a workspace without webhooks', async () => {
      const w = await setup();
      expect((await as(w.owner).list()).body).toEqual({ webhooks: [] });
    });
  });

  describe('PATCH /api/webhooks/{webhookId}', () => {
    it('changes the url, the events, the team and enabled, and nothing else, and does not return a secret', async () => {
      const w = await setup();
      const { webhook: made, secret } = await make(w.owner);
      const before = await row(made.id);
      const response = await as(w.owner).update(made.id, {
        url: 'https://changed.example.test/hook',
        events: ['comment.updated', 'issue.updated'],
        teamId: w.team.id,
        enabled: false,
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(webhookSchema.parse(response.body)).toMatchObject({
        id: made.id,
        url: 'https://changed.example.test/hook',
        events: ['comment.updated', 'issue.updated'],
        teamId: w.team.id,
        enabled: false,
        disabledReason: null,
        createdById: w.owner,
      });
      expect(response.text).not.toContain(secret);
      const after = await row(made.id);
      expect(after?.secretEncrypted.equals(before?.secretEncrypted ?? Buffer.alloc(0))).toBe(true);
      expect(after?.updatedAt.getTime()).toBeGreaterThanOrEqual(before?.updatedAt.getTime() ?? 0);
      expect(after?.createdBy).toBe(w.owner);
    });

    it('changes one field and leaves the rest, and null makes it a whole-workspace webhook again', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner, { url: URL_OK, events: ['issue.created'], teamId: w.team.id });
      const events = await as(w.owner).update(made.id, { events: ['issue.moved'] });
      expect(events.body).toMatchObject({ url: URL_OK, events: ['issue.moved'], teamId: w.team.id, enabled: true });
      const whole = await as(w.owner).update(made.id, { teamId: null });
      expect(whole.body).toMatchObject({ url: URL_OK, events: ['issue.moved'], teamId: null });
    });

    it('turns a webhook the server disabled back on, and clears the reason', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner);
      await database.db
        .update(webhook)
        .set({ enabled: false, disabledReason: '20 events in a row failed' })
        .where(eq(webhook.id, made.id));
      const listed = await as(w.owner).list();
      expect(listed.body.webhooks[0]).toMatchObject({ enabled: false, disabledReason: '20 events in a row failed' });
      const on = await as(w.owner).update(made.id, { enabled: true });
      expect(on.body).toMatchObject({ enabled: true, disabledReason: null });
      const paused = await as(w.owner).update(made.id, { enabled: false });
      expect(paused.body).toMatchObject({ enabled: false, disabledReason: null });
    });

    it('refuses a bad body (400), an empty one, a bad url and a team of another workspace, and changes nothing', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner);
      for (const body of [
        {},
        { events: [] },
        { events: ['nope'] },
        { enabled: 'yes' },
        { id: made.id },
        { secret: 'whsec_x' },
        { url: 'http://example.test/hook' },
        { url: 'not a url' },
      ]) {
        const response = await as(w.owner).update(made.id, body);
        expect(response.status, JSON.stringify(body)).toBe(400);
        expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
      }
      expect((await as(w.owner).update(made.id, { teamId: w.otherTeam.id })).status).toBe(404);
      expect((await as(w.owner).update(made.id, { teamId: 'nope' })).status).toBe(400);
      expect((await row(made.id))?.url).toBe(URL_OK);
    });

    it('does not find a webhook of another workspace, or one that does not exist', async () => {
      const w = await setup();
      const { webhook: theirs } = await make(w.otherOwner);
      for (const id of [theirs.id, '0193f500-0000-7000-8000-00000000dead']) {
        const response = await as(w.owner).update(id, { enabled: false });
        expect(response.status).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      }
      expect((await row(theirs.id))?.enabled).toBe(true);
      expect((await as(w.owner).update('not-a-uuid', { enabled: false })).status).toBe(400);
    });
  });

  describe('POST /api/webhooks/{webhookId}/rotate-secret', () => {
    it('returns a new secret once, stores it encrypted, and the old one no longer opens anything', async () => {
      const w = await setup();
      const { webhook: made, secret: first } = await make(w.owner);
      const response = await as(w.owner).rotate(made.id);
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const { webhook: rotated, secret: second } = webhookWithSecretSchema.parse(response.body);
      expect(second).toMatch(WEBHOOK_SECRET_PATTERN);
      expect(second).not.toBe(first);
      expect(rotated).toMatchObject({ id: made.id, url: URL_OK, events: ['issue.created'], enabled: true });
      const stored = await row(made.id);
      expect(decryptWebhookSecret(key, made.id, stored?.secretEncrypted ?? Buffer.alloc(0))).toBe(second);
      expect(JSON.stringify(stored)).not.toContain(second);
      expect((await as(w.owner).list()).text).not.toContain(second);
    });

    it('does not find a webhook of another workspace, or one that does not exist', async () => {
      const w = await setup();
      const { webhook: theirs } = await make(w.otherOwner);
      const before = await row(theirs.id);
      expect((await as(w.owner).rotate(theirs.id)).status).toBe(404);
      expect((await as(w.owner).rotate('0193f500-0000-7000-8000-00000000dead')).status).toBe(404);
      expect((await row(theirs.id))?.secretEncrypted.equals(before?.secretEncrypted ?? Buffer.alloc(0))).toBe(true);
    });
  });

  describe('DELETE /api/webhooks/{webhookId}', () => {
    it('deletes the webhook and its deliveries, and answers with what it removed', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner);
      await database.db.insert(webhookDelivery).values({
        webhookId: made.id,
        eventId: '0193f500-0000-7000-8000-0000000000e1',
        eventType: 'issue.created',
        attempt: 1,
      });
      const response = await as(w.owner).remove(made.id);
      expect(response.status).toBe(200);
      expect(webhookSchema.parse(response.body).id).toBe(made.id);
      expect(await row(made.id)).toBeUndefined();
      expect(await database.db.select().from(webhookDelivery).where(eq(webhookDelivery.webhookId, made.id))).toEqual(
        [],
      );
      expect((await as(w.owner).remove(made.id)).status).toBe(404);
      expect((await as(w.owner).list()).body.webhooks).toEqual([]);
    });

    it('does not delete a webhook of another workspace', async () => {
      const w = await setup();
      const { webhook: theirs } = await make(w.otherOwner);
      expect((await as(w.owner).remove(theirs.id)).status).toBe(404);
      expect(await row(theirs.id)).toBeDefined();
    });
  });

  describe('who may', () => {
    it('refuses a member with 403 on every route, and changes nothing', async () => {
      const w = await setup();
      const { webhook: made, secret } = await make(w.owner);
      const before = await row(made.id);
      const responses = [
        await as(w.member).create({ url: URL_OK, events: ['issue.created'] }),
        await as(w.member).list(),
        await as(w.member).update(made.id, { enabled: false }),
        await as(w.member).rotate(made.id),
        await as(w.member).remove(made.id),
      ];
      for (const response of responses) {
        expect(response.status, response.text).toBe(403);
        expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
        expect(response.text).not.toContain(secret);
        expect(response.text).not.toContain(URL_OK);
      }
      expect(await row(made.id)).toEqual(before);
      expect((await as(w.owner).list()).body.webhooks).toHaveLength(1);
    });

    it('answers a member 403, not 400, even for a url or body that would be refused', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner);
      const response = await as(w.member).create({ url: 'http://example.test/hook', events: ['issue.created'] });
      expect(response.status).toBe(403);
      expect((await as(w.member).update(made.id, { url: 'http://example.test/hook' })).status).toBe(403);
      expect((await row(made.id))?.url).toBe(URL_OK);
    });

    it('refuses a person in no workspace with 404, and nobody signed in with 401', async () => {
      const w = await setup();
      const { webhook: made } = await make(w.owner);
      // A former owner: removed from the workspace.
      const stranger = (
        await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner', removedAt: new Date() })
      ).userId;
      for (const response of [
        await as(stranger).create({ url: URL_OK, events: ['issue.created'] }),
        await as(stranger).list(),
        await as(stranger).update(made.id, { enabled: false }),
        await as(stranger).rotate(made.id),
        await as(stranger).remove(made.id),
      ]) {
        expect(response.status, response.text).toBe(404);
      }
      for (const response of [
        await http()
          .post('/api/webhooks')
          .send({ url: URL_OK, events: ['issue.created'] }),
        await http().get('/api/webhooks'),
        await http().patch(`/api/webhooks/${made.id}`).send({ enabled: false }),
        await http().post(`/api/webhooks/${made.id}/rotate-secret`).send({}),
        await http().delete(`/api/webhooks/${made.id}`),
      ]) {
        expect(response.status).toBe(401);
      }
    });
  });

  it('never writes a secret, a key or a ciphertext to the log, and logs nothing but ids', async () => {
    const lines: string[] = [];
    const record = (...args: unknown[]) => void lines.push(JSON.stringify(args));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(record);
    }
    const w = await setup();
    const { webhook: made, secret } = await make(w.owner);
    const { secret: rotated } = webhookWithSecretSchema.parse((await as(w.owner).rotate(made.id)).body);
    await as(w.owner).update(made.id, { url: 'https://zz-url-canary.example.test/hook' });
    await as(w.owner).list();
    await as(w.member).rotate(made.id);
    await as(w.owner).create({ url: 'http://example.test/zz-bad', events: ['issue.created'] });
    await as(w.owner).remove(made.id);
    const stored = Buffer.from(key).toString('hex');
    const log = lines.join('\n');
    expect(lines.length).toBeGreaterThan(0);
    for (const needle of [
      secret,
      rotated,
      secret.slice('whsec_'.length),
      rotated.slice('whsec_'.length),
      stored,
      SIGN_IN_CODE_SECRET,
    ]) {
      expect(log).not.toContain(needle);
    }
    expect(log).not.toContain('zz-url-canary');
  });
});
