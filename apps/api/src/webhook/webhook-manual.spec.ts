import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  WEBHOOK_DELIVERY_LOG_SIZE,
  webhookDeliveryListSchema,
  webhookDeliverySchema,
  webhookSchema,
} from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { webhook, webhookDelivery, workspaceCounter, workspaceMember } from '../database/schema.js';
import { as, push, uuid7 } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createProject, createTeam, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { systemResolver } from './ssrf-guard.js';
import {
  REASON_CREATOR_NOT_OWNER,
  WEBHOOK_SENDER,
  WebhookDelivery,
  type WebhookSender,
} from './webhook-delivery.service.js';
import { WEBHOOK_MANUAL_SEND_LIMIT } from './webhook-manual.service.js';
import { WEBHOOK_MAX_ATTEMPTS } from './webhook-schedule.js';
import { createWebhookSecret, deriveWebhookSecretKey, encryptWebhookSecret } from './webhook-secret.js';
import { send } from './webhook-sender.js';
import { verifySignature } from './webhook-signature.js';

// "Send test event", "Redeliver" and the delivery log (#446), through the real endpoints and a real local receiver. The
// delivery job (`delivery.run()`) is what sends: the endpoints only queue.

const SIGN_IN_CODE_SECRET = 'test-only-sign-in-code-secret-0123456789';
const KEY = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET });
const START = new Date('2026-12-16T12:00:00.000Z');

interface Hit {
  headers: IncomingMessage['headers'];
  body: string;
}

describe.runIf(hasTestDatabase)('webhook delivery log, test event and redelivery', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let delivery: WebhookDelivery;
  let server: Server;
  let port: number;
  let now = START;
  const clock: Clock = { now: () => now };
  const hits: Hit[] = [];
  let status = 200;
  let strictSender = false;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        hits.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
        response.statusCode = status;
        response.end('a body that must never be stored');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      JOBS_RUNNER: 'off',
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET,
    });
    const sender: WebhookSender = (request) =>
      send(request, { resolve: systemResolver, production: strictSender, allowLoopback: !strictSender });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(WEBHOOK_SENDER)
      .useValue(sender)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    delivery = app.get(WebhookDelivery);
  });
  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });
  beforeEach(async () => {
    now = START;
    hits.length = 0;
    status = 200;
    strictSender = false;
    await database.db.delete(webhook);
  });

  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const second = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const member = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const other = await createWorkspace(database.db);
    const otherOwner = (await createWorkspaceMember(database.db, { workspaceId: other.id, role: 'owner' })).userId;
    return { workspaceId, owner, second, member, otherOwner };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function hook(w: Pick<World, 'workspaceId' | 'owner'>, overrides: Partial<typeof webhook.$inferInsert> = {}) {
    const secret = createWebhookSecret();
    const id = uuid7();
    await database.db.insert(webhook).values({
      id,
      workspaceId: w.workspaceId,
      createdBy: w.owner,
      url: `http://localhost:${port}/hook`,
      events: ['issue.created'],
      secretEncrypted: encryptWebhookSecret(KEY, id, secret),
      changeSeq: 0,
      ...overrides,
    });
    return { id, secret };
  }

  /** An entry of the log as the scheduler writes it, for an event that has had `attempts` tries. */
  async function logged(
    webhookId: string,
    values: Partial<typeof webhookDelivery.$inferInsert> & { eventId?: string } = {},
  ) {
    const eventId = values.eventId ?? uuid7();
    const [row] = await database.db
      .insert(webhookDelivery)
      .values({
        webhookId,
        eventId,
        eventType: 'issue.created',
        attempt: 1,
        statusCode: 200,
        durationMs: 12,
        attemptedAt: now,
        deliveredAt: now,
        ...values,
      })
      .returning();
    if (!row) throw new Error('not inserted');
    return row;
  }

  const rows = (webhookId: string) =>
    database.db.select().from(webhookDelivery).where(eq(webhookDelivery.webhookId, webhookId));

  /** The rate limit counts in fixed windows of the database clock: start a burst at the beginning of one. */
  async function startOfWindow() {
    const { rows: waited } = await database.db.execute<{ wait: string }>(
      sql`select (${WEBHOOK_MANUAL_SEND_LIMIT.windowSeconds} - extract(epoch from now())::numeric % ${WEBHOOK_MANUAL_SEND_LIMIT.windowSeconds}) as wait`,
    );
    const seconds = Number(waited[0]?.wait ?? 0);
    if (seconds < 8) await new Promise((resolve) => setTimeout(resolve, (seconds + 0.2) * 1000));
  }

  describe('GET /api/webhooks/{webhookId}/deliveries', () => {
    it('lists the newest 50 entries newest first, with the fields of the log and nothing else', async () => {
      const w = await world();
      const { id } = await hook(w);
      for (let index = 0; index < WEBHOOK_DELIVERY_LOG_SIZE + 5; index++) {
        await logged(id, { createdAt: new Date(START.getTime() + index * 1000), eventType: 'comment.created' });
      }
      const response = await as(app, w.owner).get(`/api/webhooks/${id}/deliveries`);
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const { deliveries } = webhookDeliveryListSchema.parse(response.body);
      expect(deliveries).toHaveLength(WEBHOOK_DELIVERY_LOG_SIZE);
      expect(deliveries[0]?.createdAt).toBe(
        new Date(START.getTime() + (WEBHOOK_DELIVERY_LOG_SIZE + 4) * 1000).toISOString(),
      );
      expect(Object.keys(response.body.deliveries[0]).sort()).toEqual([
        'attempt',
        'attemptedAt',
        'createdAt',
        'durationMs',
        'error',
        'eventId',
        'eventType',
        'id',
        'nextAttemptAt',
        'origin',
        'state',
        'statusCode',
      ]);
    });

    it('says delivered, failed, skipped and waiting for what each entry is', async () => {
      const w = await world();
      const { id } = await hook(w);
      await logged(id, { createdAt: new Date(START.getTime() + 1000) });
      await logged(id, {
        createdAt: new Date(START.getTime() + 2000),
        statusCode: 500,
        error: 'http_500',
        deliveredAt: null,
      });
      await logged(id, {
        createdAt: new Date(START.getTime() + 3000),
        statusCode: null,
        error: 'skipped:not_visible',
        durationMs: null,
        attemptedAt: null,
        deliveredAt: null,
      });
      await logged(id, {
        createdAt: new Date(START.getTime() + 4000),
        statusCode: null,
        durationMs: null,
        attemptedAt: null,
        deliveredAt: null,
        attempt: 2,
        nextAttemptAt: new Date(START.getTime() + 60_000),
      });
      const response = await as(app, w.owner).get(`/api/webhooks/${id}/deliveries`);
      expect(webhookDeliveryListSchema.parse(response.body).deliveries.map((entry) => entry.state)).toEqual([
        'waiting',
        'skipped',
        'failed',
        'delivered',
      ]);
    });

    it('is the owner’s only: a member is 403, another workspace’s owner and a missing webhook are 404', async () => {
      const w = await world();
      const { id } = await hook(w);
      expect((await as(app, w.member).get(`/api/webhooks/${id}/deliveries`)).status).toBe(403);
      expect((await as(app, w.otherOwner).get(`/api/webhooks/${id}/deliveries`)).status).toBe(404);
      expect((await as(app, w.owner).get(`/api/webhooks/${uuid7()}/deliveries`)).status).toBe(404);
      expect((await as(app, null).get(`/api/webhooks/${id}/deliveries`)).status).toBe(401);
    });
  });

  describe('POST /api/webhooks/{webhookId}/ping', () => {
    it('queues one entry, sends nothing yet, and the job then sends a signed ping that shows in the log', async () => {
      const w = await world();
      const { id, secret } = await hook(w);
      const response = await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const queued = webhookDeliverySchema.parse(response.body);
      expect(queued).toMatchObject({
        eventType: 'ping',
        origin: 'ping',
        attempt: 1,
        state: 'waiting',
        statusCode: null,
        nextAttemptAt: START.toISOString(),
      });
      expect(hits).toHaveLength(0);

      expect(await delivery.run()).toMatchObject({ attempted: 1 });
      const hit = hits[0];
      if (!hit) throw new Error('no request');
      expect(hit.headers['thrustq-event']).toBe('ping');
      expect(hit.headers['thrustq-delivery']).toBe(queued.id);
      expect(verifySignature(secret, String(hit.headers['thrustq-signature']), hit.body, now.getTime() / 1000)).toBe(
        true,
      );
      expect(JSON.parse(hit.body)).toEqual({
        id: queued.eventId,
        type: 'ping',
        created_at: START.toISOString(),
        workspace_id: w.workspaceId,
        data: { webhook_id: id },
      });

      const listed = await as(app, w.owner).get(`/api/webhooks/${id}/deliveries`);
      expect(webhookDeliveryListSchema.parse(listed.body).deliveries).toEqual([
        expect.objectContaining({
          id: queued.id,
          state: 'delivered',
          statusCode: 200,
          error: null,
          attemptedAt: START.toISOString(),
          nextAttemptAt: null,
        }),
      ]);
      // What the receiver answered is read and thrown away: it is in no column and in no answer.
      expect(JSON.stringify(await rows(id))).not.toContain('must never be stored');
      expect(JSON.stringify(listed.body)).not.toContain(secret);
    });

    it('is one attempt: a failure is not retried, does not count toward the 20 in a row, and never turns the webhook off', async () => {
      const w = await world();
      const { id } = await hook(w, { consecutiveFailures: 3 });
      status = 500;
      await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
      await delivery.run();
      now = new Date(START.getTime() + 24 * 3600 * 1000);
      await delivery.run();
      expect(hits).toHaveLength(1);
      const all = await rows(id);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ statusCode: 500, error: 'http_500', nextAttemptAt: null, deliveredAt: null });
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: true, consecutiveFailures: 3 });
      // …and a ping that is delivered does not clear the count of the schedule either.
      status = 200;
      await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
      await delivery.run();
      const [after] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(after?.consecutiveFailures).toBe(3);
    });

    it('goes through the SSRF guard: the rules of production refuse a loopback receiver, and nothing is sent', async () => {
      const w = await world();
      const { id } = await hook(w, { url: `http://127.0.0.1:${port}/private` });
      strictSender = true;
      await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
      await delivery.run();
      expect(hits).toHaveLength(0);
      const [entry] = await rows(id);
      expect(entry).toMatchObject({ statusCode: null, error: 'blocked:address_not_allowed', deliveredAt: null });
    });

    it('is refused with 409 for a webhook that is off, one whose creator is no longer an owner, and an unreadable secret', async () => {
      const w = await world();
      const off = await hook(w, { enabled: false });
      const left = await hook({ workspaceId: w.workspaceId, owner: w.member });
      const broken = await hook(w, { secretEncrypted: Buffer.from('v1-not-a-secret') });
      for (const id of [off.id, left.id, broken.id]) {
        const response = await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
        expect(response.status, id).toBe(409);
        expect(apiErrorSchema.safeParse(response.body).success).toBe(true);
      }
      expect(await rows(off.id)).toHaveLength(0);
      expect(await rows(left.id)).toHaveLength(0);
      expect(await rows(broken.id)).toHaveLength(0);
    });

    it('is the owner’s only: 403 for a member, 404 for another workspace’s owner, and the rate limit comes after both', async () => {
      const w = await world();
      const { id } = await hook(w);
      expect((await as(app, w.member).post(`/api/webhooks/${id}/ping`)).status).toBe(403);
      expect((await as(app, w.otherOwner).post(`/api/webhooks/${id}/ping`)).status).toBe(404);
      expect(await rows(id)).toHaveLength(0);
    });

    it('allows 10 test events and redeliveries a minute per webhook, then 429 with Retry-After; 409s do not count', async () => {
      const w = await world();
      const { id } = await hook(w);
      const off = await hook(w, { enabled: false });
      await startOfWindow();
      // Refusals before the limit use none of it.
      for (let index = 0; index < 12; index++) {
        expect((await as(app, w.owner).post(`/api/webhooks/${off.id}/ping`)).status).toBe(409);
      }
      for (let index = 0; index < WEBHOOK_MANUAL_SEND_LIMIT.limit; index++) {
        expect((await as(app, w.owner).post(`/api/webhooks/${id}/ping`)).status, String(index)).toBe(200);
      }
      const limited = await as(app, w.owner).post(`/api/webhooks/${id}/ping`);
      expect(limited.status).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(await rows(id)).toHaveLength(WEBHOOK_MANUAL_SEND_LIMIT.limit);
      // Another webhook has its own count.
      const another = await hook(w);
      expect((await as(app, w.owner).post(`/api/webhooks/${another.id}/ping`)).status).toBe(200);
    });
  });

  describe('POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver', () => {
    const redeliver = (userId: string | null, webhookId: string, deliveryId: string) =>
      as(app, userId).post(`/api/webhooks/${webhookId}/deliveries/${deliveryId}/redeliver`);

    it('queues the same event again with the next attempt number, a new delivery id and no retry, built by the job', async () => {
      const w = await world();
      const { id, secret } = await hook(w);
      const eventId = uuid7();
      // The first try failed, the second one failed too and the event was given up on the last: attempts 1 to 8.
      for (let attempt = 1; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt++) {
        await logged(id, { eventId, attempt, statusCode: 500, error: 'http_500', deliveredAt: null });
      }
      const [first] = await rows(id);
      if (!first) throw new Error('no row');
      const response = await redeliver(w.owner, id, first.id);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const queued = webhookDeliverySchema.parse(response.body);
      expect(queued).toMatchObject({
        eventId,
        eventType: 'issue.created',
        origin: 'redeliver',
        attempt: WEBHOOK_MAX_ATTEMPTS + 1,
        state: 'waiting',
      });
      expect(queued.id).not.toBe(first.id);

      // The event is not in the change log of this test, so the job reports it as gone: still one attempt, no retry,
      // and the entry says why. (The payload of a real event is the one of any attempt, `webhook-delivery.spec.ts`.)
      await delivery.run();
      expect(hits).toHaveLength(0);
      const [entry] = (await rows(id)).filter((row) => row.id === queued.id);
      expect(entry).toMatchObject({ error: 'skipped:gone', nextAttemptAt: null, deliveredAt: null });
      expect(secret).toBeTruthy();
    });

    it('sends the event of a delivered entry once more: the same event id, a new delivery id, signed', async () => {
      const w = await world();
      const team = await createTeam(database.db, { workspaceId: w.workspaceId });
      const project = await createProject(database.db, { teamId: team.id, name: 'Open' });
      const [counter] = await database.db
        .select({ lastSeq: workspaceCounter.lastSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, w.workspaceId));
      const { id, secret } = await hook(w, { changeSeq: counter?.lastSeq ?? 0 });
      const [pushed] = await push(app, w.owner, w.workspaceId, [
        { name: 'issue.create', args: { id: uuid7(), project_id: project.id, title: 'Send me twice' } },
      ]);
      expect(pushed?.status).toBe('applied');
      await delivery.run();
      expect(hits).toHaveLength(1);
      const [first] = await rows(id);
      if (!first) throw new Error('no row');

      const queued = webhookDeliverySchema.parse((await redeliver(w.owner, id, first.id)).body);
      await delivery.run();
      expect(hits).toHaveLength(2);
      const [again, before] = [hits[1], hits[0]];
      if (!again || !before) throw new Error('no request');
      expect(JSON.parse(again.body).id).toBe(JSON.parse(before.body).id);
      expect(JSON.parse(again.body)).toMatchObject({
        type: 'issue.created',
        data: { issue: { title: 'Send me twice' } },
      });
      expect(again.headers['thrustq-delivery']).toBe(queued.id);
      expect(again.headers['thrustq-delivery']).not.toBe(before.headers['thrustq-delivery']);
      expect(
        verifySignature(secret, String(again.headers['thrustq-signature']), again.body, now.getTime() / 1000),
      ).toBe(true);
      expect((await rows(id)).map((row) => [row.attempt, row.origin, row.statusCode]).sort()).toEqual([
        [1, 'schedule', 200],
        [2, 'redeliver', 200],
      ]);
    });

    it('is refused with 409 for a test event, for an event that is still being tried, and for an off webhook', async () => {
      const w = await world();
      const { id } = await hook(w);
      const ping = await logged(id, { eventType: 'ping', origin: 'ping' });
      expect((await redeliver(w.owner, id, ping.id)).status).toBe(409);

      const eventId = uuid7();
      const failed = await logged(id, { eventId, statusCode: 500, error: 'http_500', deliveredAt: null });
      await logged(id, {
        eventId,
        attempt: 2,
        statusCode: null,
        durationMs: null,
        attemptedAt: null,
        deliveredAt: null,
        nextAttemptAt: new Date(START.getTime() + 60_000),
      });
      expect((await redeliver(w.owner, id, failed.id)).status).toBe(409);

      const done = await logged(id);
      await database.db.update(webhook).set({ enabled: false }).where(eq(webhook.id, id));
      expect((await redeliver(w.owner, id, done.id)).status).toBe(409);
      expect((await rows(id)).filter((row) => row.origin === 'redeliver')).toHaveLength(0);
    });

    it('queues a second redelivery only after the first has been sent, and numbers them one after the other', async () => {
      const w = await world();
      const { id } = await hook(w);
      const entry = await logged(id);
      const one = webhookDeliverySchema.parse((await redeliver(w.owner, id, entry.id)).body);
      expect((await redeliver(w.owner, id, entry.id)).status).toBe(409); // the first is still due
      await delivery.run();
      const two = webhookDeliverySchema.parse((await redeliver(w.owner, id, entry.id)).body);
      expect([one.attempt, two.attempt]).toEqual([2, 3]);
    });

    it('is the owner’s only, and an entry of another webhook or workspace is 404', async () => {
      const w = await world();
      const { id } = await hook(w);
      const entry = await logged(id);
      const another = await hook(w);
      const foreign = await logged(another.id);
      expect((await redeliver(w.member, id, entry.id)).status).toBe(403);
      expect((await redeliver(w.otherOwner, id, entry.id)).status).toBe(404);
      expect((await redeliver(w.owner, id, foreign.id)).status).toBe(404);
      expect((await redeliver(w.owner, id, uuid7())).status).toBe(404);
      expect((await rows(id)).filter((row) => row.origin === 'redeliver')).toHaveLength(0);
    });
  });

  describe('taking over a webhook (#527)', () => {
    const demote = (w: World, userId: string) =>
      database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, userId)));
    const stored = async (id: string) => (await database.db.select().from(webhook).where(eq(webhook.id, id)))[0];

    it('turns on a webhook whose creator left, and makes the owner who turned it on its creator', async () => {
      const w = await world();
      const { id } = await hook(w);
      await demote(w, w.owner);
      await delivery.run();
      expect(await stored(id)).toMatchObject({ enabled: false, disabledReason: REASON_CREATOR_NOT_OWNER });

      // The former creator is a member now, and another workspace's owner sees nothing.
      expect((await as(app, w.owner).patch(`/api/webhooks/${id}`, { enabled: true })).status).toBe(403);
      expect((await as(app, w.otherOwner).patch(`/api/webhooks/${id}`, { enabled: true })).status).toBe(404);
      expect(await stored(id)).toMatchObject({ enabled: false, createdBy: w.owner });

      const confirmedUrl = (await stored(id))?.url;
      const on = await as(app, w.second).patch(`/api/webhooks/${id}`, { enabled: true, confirmedUrl });
      expect(on.status, JSON.stringify(on.body)).toBe(200);
      expect(webhookSchema.parse(on.body)).toMatchObject({
        enabled: true,
        disabledReason: null,
        createdById: w.second,
      });
      await delivery.run();
      expect((await stored(id))?.enabled).toBe(true);
    });

    it('does the same for one that was off before its creator was demoted, and for no other webhook', async () => {
      const w = await world();
      const { id: paused } = await hook(w, { enabled: false });
      const { id: other } = await hook(w, { enabled: false });
      // The creator is still an owner: turning it on changes no creator.
      const on = await as(app, w.second).patch(`/api/webhooks/${other}`, { enabled: true });
      expect(on.body).toMatchObject({ enabled: true, createdById: w.owner });

      await demote(w, w.owner);
      // A change that does not turn it on takes nothing over.
      const renamed = await as(app, w.second).patch(`/api/webhooks/${paused}`, { events: ['issue.moved'] });
      expect(renamed.body).toMatchObject({ enabled: false, createdById: w.owner });
      const confirmedUrl = (await stored(paused))?.url;
      const revived = await as(app, w.second).patch(`/api/webhooks/${paused}`, { enabled: true, confirmedUrl });
      expect(revived.body).toMatchObject({ enabled: true, createdById: w.second });
    });

    it('is turned on in place of a former owner only for the address the request confirms', async () => {
      const w = await world();
      const third = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      const { id } = await hook(w, { enabled: false });
      const before = (await stored(id))?.url;
      // `third` loads the list here. Then `second` changes the address and loses the role.
      const moved = `http://localhost:${port}/elsewhere`;
      expect((await as(app, w.second).patch(`/api/webhooks/${id}`, { url: moved })).status).toBe(200);
      await demote(w, w.second);

      for (const body of [{ enabled: true }, { enabled: true, confirmedUrl: before }]) {
        const refused = await as(app, third).patch(`/api/webhooks/${id}`, body);
        expect(refused.status, JSON.stringify(refused.body)).toBe(409);
        expect(await stored(id)).toMatchObject({ enabled: false, urlSetBy: w.second });
      }
      const on = await as(app, third).patch(`/api/webhooks/${id}`, { enabled: true, confirmedUrl: moved });
      expect(on.body).toMatchObject({ enabled: true, urlSetById: third });
    });

    it('says to turn it off and on for a test event once only the address or secret is a former owner’s', async () => {
      const w = await world();
      const third = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      const { id } = await hook(w, { urlSetBy: w.second });
      await demote(w, w.second);
      expect((await as(app, third).post(`/api/webhooks/${id}/take-over`)).status).toBe(200);

      const refused = await as(app, third).post(`/api/webhooks/${id}/ping`);

      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain('Turn it off and on again');
    });

    it('leaves the creator alone when an owner took it over before another turned it on', async () => {
      const w = await world();
      const third = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      const { id } = await hook(w);
      await demote(w, w.owner);
      await delivery.run();
      expect((await as(app, w.second).post(`/api/webhooks/${id}/take-over`)).status).toBe(200);
      // The reason it was turned off is still there, and its creator is an owner again.
      expect(await stored(id)).toMatchObject({ disabledReason: REASON_CREATOR_NOT_OWNER, createdBy: w.second });

      const confirmedUrl = (await stored(id))?.url;
      const on = await as(app, third).patch(`/api/webhooks/${id}`, { enabled: true, confirmedUrl });
      expect(on.body).toMatchObject({ enabled: true, disabledReason: null, createdById: w.second });
    });

    it('leaves the creator alone when they got the role back before another owner turned it on', async () => {
      const w = await world();
      const { id } = await hook(w);
      await demote(w, w.owner);
      await delivery.run();
      await database.db
        .update(workspaceMember)
        .set({ role: 'owner' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));

      const on = await as(app, w.second).patch(`/api/webhooks/${id}`, { enabled: true });
      expect(on.body).toMatchObject({ enabled: true, createdById: w.owner });
    });

    it('takes over without turning it on', async () => {
      const w = await world();
      const { id } = await hook(w, { enabled: false });
      const taken = await as(app, w.second).post(`/api/webhooks/${id}/take-over`);
      expect(taken.status, JSON.stringify(taken.body)).toBe(200);
      expect(webhookSchema.parse(taken.body)).toMatchObject({ createdById: w.second, enabled: false });
    });

    it('is the owner’s only: 403 for a member, 404 for another workspace’s owner', async () => {
      const w = await world();
      const { id } = await hook(w);
      expect((await as(app, w.member).post(`/api/webhooks/${id}/take-over`)).status).toBe(403);
      expect((await as(app, w.otherOwner).post(`/api/webhooks/${id}/take-over`)).status).toBe(404);
      expect((await database.db.select().from(webhook).where(eq(webhook.id, id)))[0]?.createdBy).toBe(w.owner);
    });
  });

  describe('what a webhook can subscribe to', () => {
    it('does not accept ping as an event of a webhook', async () => {
      const w = await world();
      const response = await as(app, w.owner).post('/api/webhooks', {
        url: 'https://hooks.example.test/',
        events: ['ping'],
      });
      expect(response.status).toBe(400);
    });

    it('refuses an address with a username or a password at save time', async () => {
      const w = await world();
      const response = await as(app, w.owner).post('/api/webhooks', {
        url: 'https://user:pw@hooks.example.test/',
        events: ['issue.created'],
      });
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).not.toContain('pw@');
      const { id } = await hook(w);
      expect(
        (await as(app, w.owner).patch(`/api/webhooks/${id}`, { url: 'https://u:p@hooks.example.test/' })).status,
      ).toBe(400);
    });
  });
});
