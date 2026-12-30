import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { Database } from '../database/database.js';
import {
  activityEvent,
  change,
  comment,
  project,
  team,
  webhook,
  webhookDelivery,
  workspaceCounter,
  workspaceMember,
} from '../database/schema.js';
import { IssueReader } from '../issue-api/issue-reader.service.js';
import { Jobs } from '../jobs/jobs.js';
import { as, push, uuid7 } from '../leak-suite/world.js';
import { MailService } from '../mail/mail.service.js';
import { PermissionService } from '../permission/permission.service.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createCycle,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { sentEmails } from '../test/mail.js';
import { systemResolver } from './ssrf-guard.js';
import { WebhookService } from './webhook.service.js';
import {
  REASON_CREATOR_NOT_OWNER,
  REASON_EDITOR_NOT_OWNER,
  REASON_SECRET_UNREADABLE,
  reasonTooManyFailures,
  WEBHOOK_ATTEMPTS_PER_VISIT,
  WEBHOOK_CHANGE_BATCH,
  WEBHOOK_LEASE_SECONDS,
  WEBHOOK_RUN_BUDGET_MS,
  WEBHOOK_SENDER,
  WEBHOOK_SLOW_LANES,
  WEBHOOK_SLOW_MS,
  WebhookDelivery,
  type WebhookSender,
} from './webhook-delivery.service.js';
import { WebhookManual } from './webhook-manual.service.js';
import { WebhookPayloads } from './webhook-payload.js';
import { WEBHOOK_FAILURE_LIMIT, WEBHOOK_MAX_ATTEMPTS } from './webhook-schedule.js';
import { createWebhookSecret, deriveWebhookSecretKey, encryptWebhookSecret } from './webhook-secret.js';
import { send } from './webhook-sender.js';
import { verifySignature } from './webhook-signature.js';

// Delivery (#443) end to end: events written by the real mutations (sync push) after a commit, read from the change
// log, delivered to a real local receiver, signed, retried on a clock the test moves, and the rules around them: who
// the webhook acts as, what it may see, when it turns off. The pieces have their own specs: the guard
// (`ssrf-guard.spec.ts`), the request (`webhook-sender.spec.ts`), the signature and the schedule.

const SIGN_IN_CODE_SECRET = 'test-only-sign-in-code-secret-0123456789';
const KEY = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET });
const START = new Date('2026-12-16T12:00:00.000Z');

interface Hit {
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
  /** The test clock when the request arrived. */
  at: Date;
}

describe.runIf(hasTestDatabase)('webhook delivery', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let delivery: WebhookDelivery;
  let server: Server;
  let port: number;
  let now = START;
  const clock: Clock = { now: () => now };
  const hits: Hit[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let answer: (hit: Hit, response: ServerResponse) => void | Promise<void> = (_, response) => {
    response.statusCode = 200;
    response.end();
  };
  /** Whether the sender runs with the rules of production (loopback refused, https only). */
  let strictSender = false;

  beforeAll(async () => {
    server = createServer((request, response) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', async () => {
        const hit = {
          url: request.url ?? '',
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          at: now,
        };
        hits.push(hit);
        // The request ends when its answer is written, before the sender can make the next one.
        let ended = false;
        const end = () => {
          if (!ended) inFlight--;
          ended = true;
        };
        response.on('finish', end);
        response.on('close', end);
        await answer(hit, response);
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
    // Nothing of an earlier test is still being sent.
    await delivery.idle();
    delivery.slowMs = WEBHOOK_SLOW_MS;
    delivery.runBudgetMs = WEBHOOK_RUN_BUDGET_MS;
    now = START;
    hits.length = 0;
    inFlight = 0;
    maxInFlight = 0;
    strictSender = false;
    answer = (_, response) => {
      response.statusCode = 200;
      response.end();
    };
    // Every test starts with no webhook of an earlier one: the job looks at every webhook of the database.
    await database.db.delete(webhook);
  });

  const receiver = (path = '/hook') => `http://localhost:${port}${path}`;
  const later = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };

  /** A workspace: an owner, a team with a public project and a member, and a private project in the team. */
  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const open = await createProject(database.db, { teamId: team.id, name: 'Open' });
    const secret = await createProject(database.db, { teamId: team.id, name: 'Secret', access: 'private' });
    const member = (await createTeamMember(database.db, { teamId: team.id })).userId;
    return { workspaceId, owner, team, open, secret, member };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** A webhook as an owner made it, with a secret the test knows. It reads the change log from now on. */
  /** The address a webhook has now: what an owner confirms when they turn it on in place of another. */
  const urlOf = async (id: string) =>
    (await database.db.select().from(webhook).where(eq(webhook.id, id)))[0]?.url ?? '';

  async function hook(
    w: Pick<World, 'workspaceId' | 'owner'>,
    overrides: Partial<typeof webhook.$inferInsert> = {},
  ): Promise<{ id: string; secret: string }> {
    const secret = createWebhookSecret();
    const id = uuid7();
    const [counter] = await database.db
      .select({ lastSeq: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, w.workspaceId));
    await database.db.insert(webhook).values({
      id,
      workspaceId: w.workspaceId,
      createdBy: w.owner,
      url: receiver(),
      events: [
        'issue.created',
        'issue.updated',
        'issue.moved',
        'comment.created',
        'comment.updated',
        'comment.deleted',
      ],
      secretEncrypted: encryptWebhookSecret(KEY, id, secret),
      changeSeq: counter?.lastSeq ?? 0,
      ...overrides,
    });
    return { id, secret };
  }

  const pushAs = (w: Pick<World, 'workspaceId'>, userId: string, name: string, args: Record<string, unknown>) =>
    push(app, userId, w.workspaceId, [{ name, args }]).then(([result]) => {
      expect(result?.status, JSON.stringify(result)).toBe('applied');
      return result;
    });
  const newIssue = async (w: World, projectId = w.open.id, title = 'A new issue') => {
    const id = uuid7();
    await pushAs(w, w.owner, 'issue.create', { id, project_id: projectId, title });
    return id;
  };

  const rows = (webhookId: string) =>
    database.db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.webhookId, webhookId))
      .orderBy(asc(webhookDelivery.eventId), asc(webhookDelivery.attempt));
  const payloadOf = (index = 0) => JSON.parse(hits[index]?.body ?? 'null');
  const types = () => hits.map((hit) => hit.headers['thrustq-event']);

  describe('events from the change log', () => {
    it('delivers issue.created after the commit, signed, with the headers and the issue as the API shapes it', async () => {
      const w = await world();
      const { id: webhookId, secret } = await hook(w);
      const issueId = await newIssue(w);
      expect(hits).toHaveLength(0); // the write returned before anything was sent

      expect(await delivery.run()).toMatchObject({ queued: 1, attempted: 1 });

      expect(hits).toHaveLength(1);
      const hit = hits[0];
      if (!hit) throw new Error('no request');
      expect(hit.url).toBe('/hook');
      expect(hit.headers['thrustq-event']).toBe('issue.created');
      expect(hit.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(verifySignature(secret, String(hit.headers['thrustq-signature']), hit.body, now.getTime() / 1000)).toBe(
        true,
      );
      const payload = payloadOf();
      expect(payload).toMatchObject({
        type: 'issue.created',
        workspace_id: w.workspaceId,
        data: { issue: { id: issueId, title: 'A new issue', workspace_id: w.workspaceId, status: expect.any(String) } },
      });
      expect(payload.data.issue.key).toMatch(/^[A-Z]+-\d+$/);
      expect(Object.keys(payload).sort()).toEqual(['actor', 'created_at', 'data', 'id', 'seq', 'type', 'workspace_id']);
      expect(payload.actor).toEqual({ id: w.owner, name: expect.any(String) });
      const [event] = await database.db
        .select()
        .from(activityEvent)
        .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'issue_created')));
      expect(payload.id).toBe(event?.id);
      expect(payload.created_at).toBe(event?.createdAt.toISOString());

      const [row] = await rows(webhookId);
      expect(hit.headers['thrustq-delivery']).toBe(row?.id);
      expect(row).toMatchObject({
        attempt: 1,
        eventId: event?.id,
        eventType: 'issue.created',
        statusCode: 200,
        error: null,
        nextAttemptAt: null,
        deliveredAt: now,
      });
      expect(row?.durationMs).toBeGreaterThanOrEqual(0);

      // A second run finds nothing new, and sends nothing again.
      expect(await delivery.run()).toMatchObject({ queued: 0, attempted: 0 });
      expect(hits).toHaveLength(1);
    });

    it('delivers an update with the changed field, a comment as created, edited and deleted, and a move', async () => {
      const w = await world();
      await hook(w);
      const issueId = await newIssue(w);
      await delivery.run();
      hits.length = 0;
      const byType = (type: string) =>
        hits.map((_, index) => payloadOf(index)).find((payload) => payload.type === type);

      await pushAs(w, w.owner, 'issue.set_status', { issue_id: issueId, status: 'in_progress' });
      await delivery.run();
      expect(types()).toEqual(['issue.updated']);
      expect(byType('issue.updated').data.changes).toEqual([
        {
          field: 'status',
          from: 'backlog',
          to: 'in_progress',
          from_status_id: expect.any(String),
          from_status_name: 'Backlog',
          to_status_id: expect.any(String),
          to_status_name: 'In Progress',
        },
      ]);
      expect(byType('issue.updated').data.issue).toMatchObject({ id: issueId, status: 'in_progress' });
      hits.length = 0;

      const commentId = uuid7();
      await pushAs(w, w.owner, 'comment.create', { id: commentId, issue_id: issueId, body: 'First' });
      await delivery.run();
      expect(types()).toEqual(['comment.created']);
      expect(byType('comment.created').data).toMatchObject({ comment: { id: commentId, body: 'First' } });
      hits.length = 0;

      await pushAs(w, w.owner, 'comment.edit', { comment_id: commentId, body: 'Edited' });
      await delivery.run();
      expect(types()).toEqual(['comment.updated']);
      expect(byType('comment.updated').data).toMatchObject({ comment: { id: commentId, body: 'Edited' } });
      hits.length = 0;

      await pushAs(w, w.owner, 'comment.delete', { comment_id: commentId });
      await delivery.run();
      expect(types()).toEqual(['comment.deleted']);
      expect(byType('comment.deleted').data).toMatchObject({
        comment: { id: commentId, issue_id: issueId },
        issue: { id: issueId },
      });
      // The body is gone with the comment, and the issue is its summary, without its text.
      expect(hits[0]?.body).not.toContain('Edited');
      expect(byType('comment.deleted').data.issue).not.toHaveProperty('description');
      hits.length = 0;

      const other = await createProject(database.db, { teamId: w.team.id, name: 'Other' });
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: other.id });
      await delivery.run();
      expect(types()).toEqual(['issue.moved']);
      expect(byType('issue.moved').data).toMatchObject({
        issue: { id: issueId, project: { id: other.id } },
        moved: { from: expect.stringMatching(/^[A-Z]+-\d+$/), to: expect.stringMatching(/^[A-Z]+-\d+$/) },
      });
    });

    it('sends a comment event with the comment, and does not send the events of a deleted comment as if it were there', async () => {
      const w = await world();
      await hook(w);
      const issueId = await newIssue(w);
      await delivery.run();
      hits.length = 0;

      const kept = uuid7();
      await pushAs(w, w.owner, 'comment.create', { id: kept, issue_id: issueId, body: 'Stays' });
      const gone = uuid7();
      await pushAs(w, w.owner, 'comment.create', { id: gone, issue_id: issueId, body: 'Deleted before delivery' });
      await pushAs(w, w.owner, 'comment.delete', { comment_id: gone });
      await delivery.run();

      const created = hits.map((_, index) => payloadOf(index)).filter((payload) => payload.type === 'comment.created');
      expect(created).toHaveLength(1);
      expect(created[0].data).toMatchObject({
        comment: { id: kept, issue_id: issueId, body: 'Stays', author: { id: w.owner } },
        issue: { id: issueId },
      });
      // The creation of the deleted comment was given up as gone, not as a failure of the receiver.
      const skipped = await database.db.select().from(webhookDelivery).where(eq(webhookDelivery.error, 'skipped:gone'));
      expect(skipped).toHaveLength(1);
      expect(skipped[0]).toMatchObject({ eventType: 'comment.created', nextAttemptAt: null, deliveredAt: null });
    });

    it('sends only the events the webhook asked for', async () => {
      const w = await world();
      await hook(w, { events: ['comment.created'] });
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'issue.set_status', { issue_id: issueId, status: 'done' });
      await pushAs(w, w.owner, 'comment.create', { id: uuid7(), issue_id: issueId, body: 'Hi' });
      await delivery.run();
      expect(types()).toEqual(['comment.created']);
    });

    it('does not replay what happened before the webhook was made, nor what happened while it was off', async () => {
      const w = await world();
      await newIssue(w); // before the webhook
      const { id } = await hook(w);
      await delivery.run();
      expect(hits).toHaveLength(0);

      // Through the API: a webhook made now starts at the current end of the log.
      const service = app.get(WebhookService);
      const made = await service.create(w.owner, { url: receiver('/api-made'), events: ['issue.created'] });
      await newIssue(w, w.open.id, 'After the API webhook');
      await delivery.run();
      expect(hits.filter((hit) => hit.url === '/api-made')).toHaveLength(1);

      // Turned off, an event passes, turned back on: that event is not sent.
      await service.update(w.owner, made.webhook.id, { enabled: false });
      hits.length = 0;
      await newIssue(w, w.open.id, 'While it was off');
      await delivery.run();
      await service.update(w.owner, made.webhook.id, { enabled: true });
      await delivery.run();
      expect(hits.filter((hit) => hit.url === '/api-made')).toHaveLength(0);
      await newIssue(w, w.open.id, 'After it was back');
      await delivery.run();
      expect(hits.filter((hit) => hit.url === '/api-made')).toHaveLength(1);
      expect(id).toBeTruthy();
    });

    it('does not send the old entries of an issue again when it moves, and sends the move once', async () => {
      const w = await world();
      await hook(w);
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'issue.set_title', { issue_id: issueId, title: 'Renamed' });
      await delivery.run();
      expect(types().sort()).toEqual(['issue.created', 'issue.updated']);
      hits.length = 0;

      const other = await createProject(database.db, { teamId: w.team.id, name: 'Other' });
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: other.id });
      await delivery.run();
      expect(types()).toEqual(['issue.moved']);
    });

    it('reads a backlog in steps that end in the middle of a transaction, and loses and repeats nothing', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created', 'issue.updated'] });
      const issues: string[] = [];
      for (let index = 0; index < 8; index++) {
        const issueId = await newIssue(w);
        issues.push(issueId);
        await pushAs(w, w.owner, 'issue.set_priority', { issue_id: issueId, priority: 'high' });
      }
      // A step reads 7 changes: far fewer than the backlog, and its edge falls between the rows of one write.
      delivery.changeBatch = 7;
      try {
        let queued = 0;
        for (let run = 0; run < 50; run++) {
          const result = await delivery.run();
          queued += result.queued;
          if (result.queued === 0) break;
        }
        expect(queued).toBe(16);
      } finally {
        delivery.changeBatch = WEBHOOK_CHANGE_BATCH;
      }
      expect(await rows(id)).toHaveLength(16);
      expect(hits).toHaveLength(16);
      expect(new Set(hits.map((_, index) => payloadOf(index).id)).size).toBe(16);
      expect(hits.filter((_, index) => payloadOf(index).type === 'issue.created')).toHaveLength(8);
    });
  });

  describe('retries', () => {
    it('retries a failing receiver at the times of the schedule, then gives the event up', async () => {
      const w = await world();
      const { id } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end('oops');
      };
      await newIssue(w);

      const expectedAt = [
        '2026-12-16T12:00:00.000Z',
        '2026-12-16T12:01:00.000Z',
        '2026-12-16T12:06:00.000Z',
        '2026-12-16T12:36:00.000Z',
        '2026-12-16T14:36:00.000Z',
        '2026-12-16T19:36:00.000Z',
        '2026-12-17T03:36:00.000Z',
        '2026-12-17T11:36:00.000Z',
      ];
      for (const [index, at] of expectedAt.entries()) {
        now = new Date(at);
        // One second before it is due, nothing is sent; at the time, one request.
        if (index > 0) {
          const before = hits.length;
          now = new Date(new Date(at).getTime() - 1000);
          await delivery.run();
          expect(hits).toHaveLength(before);
          now = new Date(at);
        }
        await delivery.run();
        expect(hits).toHaveLength(index + 1);
      }
      expect(hits.map((hit) => hit.at.toISOString())).toEqual(expectedAt);

      const all = await rows(id);
      expect(all.map((row) => row.attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      for (const row of all) {
        expect(row).toMatchObject({ statusCode: 500, error: 'http_500', deliveredAt: null, nextAttemptAt: null });
      }
      // The same event every time, a different delivery id every time, and the body says what the receiver can dedupe on.
      expect(new Set(all.map((row) => row.eventId)).size).toBe(1);
      expect(new Set(hits.map((hit) => hit.headers['thrustq-delivery'])).size).toBe(8);
      expect(new Set(hits.map((hit) => payloadOf(hits.indexOf(hit)).id)).size).toBe(1);
      expect(new Set(hits.map((hit) => hit.headers['thrustq-signature'])).size).toBe(8);

      // Given up: nothing more is ever sent for it, and the webhook counts one failed event.
      later(48 * 3600);
      await delivery.run();
      expect(hits).toHaveLength(WEBHOOK_MAX_ATTEMPTS);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: true, consecutiveFailures: 1 });
    });

    it('stops retrying when the receiver answers, and resets the failures', async () => {
      const w = await world();
      const { id } = await hook(w, { consecutiveFailures: 5 });
      let calls = 0;
      answer = (_, response) => {
        response.statusCode = ++calls < 3 ? 503 : 204;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      later(60);
      await delivery.run();
      later(300);
      await delivery.run();
      later(3600);
      await delivery.run();
      expect(hits).toHaveLength(3);
      const all = await rows(id);
      expect(all.map((row) => [row.attempt, row.statusCode, row.deliveredAt !== null])).toEqual([
        [1, 503, false],
        [2, 503, false],
        [3, 204, true],
      ]);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row?.consecutiveFailures).toBe(0);
    });

    it('signs every attempt with the secret as it is then: a rotation takes effect at once', async () => {
      const w = await world();
      const { id, secret } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      const rotated = await app.get(WebhookService).rotateSecret(w.owner, id);
      later(60);
      await delivery.run();
      expect(hits).toHaveLength(2);
      const check = (hitIndex: number, key: string) =>
        verifySignature(
          key,
          String(hits[hitIndex]?.headers['thrustq-signature']),
          hits[hitIndex]?.body ?? '',
          now.getTime() / 1000,
          120,
        );
      expect(check(0, secret)).toBe(true);
      expect(check(1, secret)).toBe(false);
      expect(check(1, rotated.secret)).toBe(true);
    });
  });

  describe('turning a webhook off', () => {
    /** An issue with its entry, and `count` deliveries of it that are on their last attempt and due now. */
    async function dueOnLastAttempt(webhookId: string, w: World, count: number) {
      for (let index = 0; index < count; index++) {
        const issue = await createIssue(database.db, { projectId: w.open.id, creatorId: w.owner });
        const [event] = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, issue.id));
        await database.db.insert(webhookDelivery).values({
          webhookId,
          eventId: event?.id ?? '',
          eventType: 'issue.created',
          attempt: WEBHOOK_MAX_ATTEMPTS,
          nextAttemptAt: now,
        });
      }
    }

    it('turns it off after 20 events in a row fail every attempt, and emails the owners, not the members', async () => {
      const w = await world();
      const second = await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' });
      const { id } = await hook(w, { url: receiver('/down') });
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      await dueOnLastAttempt(id, w, WEBHOOK_FAILURE_LIMIT - 1);
      await delivery.run();
      expect(hits).toHaveLength(WEBHOOK_FAILURE_LIMIT - 1);
      let [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({
        enabled: true,
        consecutiveFailures: WEBHOOK_FAILURE_LIMIT - 1,
        disabledReason: null,
      });
      const before = sentEmails(app).length;

      await dueOnLastAttempt(id, w, 1);
      await delivery.run();
      [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({
        enabled: false,
        disabledReason: reasonTooManyFailures(WEBHOOK_FAILURE_LIMIT),
        consecutiveFailures: WEBHOOK_FAILURE_LIMIT,
      });

      const mails = sentEmails(app).slice(before);
      const ownerEmails = [w.owner, second.userId];
      expect(mails).toHaveLength(2);
      const addresses = mails.map((mail) => mail.to).sort();
      const expected = await Promise.all(
        ownerEmails.map(
          async (userId) =>
            (await database.db.query.user.findFirst({ where: (u, { eq: is }) => is(u.id, userId) }))?.email,
        ),
      );
      expect(addresses).toEqual(expected.sort());
      for (const mail of mails) {
        expect(mail.subject).toContain('was turned off');
        expect(mail.text).toContain('localhost'); // the host
        expect(mail.text).not.toContain('/down'); // never the whole address: a path can be a secret
        expect(mail.text).toContain(reasonTooManyFailures(WEBHOOK_FAILURE_LIMIT));
      }

      // Off: nothing more is sent, and a new event is not read.
      hits.length = 0;
      await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(0);
    });

    it('does not count an event that was delivered on a later attempt, or one it did not send', async () => {
      const w = await world();
      const { id } = await hook(w, { consecutiveFailures: WEBHOOK_FAILURE_LIMIT - 1 });
      // One event is delivered: the count starts again.
      await dueOnLastAttempt(id, w, 1);
      await delivery.run();
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    });

    it('turns a webhook off when its creator is no longer an owner, delivers nothing, and gives up what waited', async () => {
      const w = await world();
      const { id } = await hook(w);
      const issueId = await newIssue(w);
      // An event about a private project, written while the creator was still an owner, not yet delivered.
      await newIssue(w, w.secret.id, 'Secret plans');
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));

      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 1, attempted: 0 });
      expect(hits).toHaveLength(0);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_CREATOR_NOT_OWNER });
      expect(await rows(id)).toHaveLength(0);
      expect(issueId).toBeTruthy();
      // A second run does not email again.
      const sent = sentEmails(app).length;
      await delivery.run();
      expect(sentEmails(app)).toHaveLength(sent);
    });

    it('is turned on again by another owner, who becomes its creator, and then acts with their visibility (#527)', async () => {
      const w = await world();
      const { userId: second } = await createWorkspaceMember(database.db, {
        workspaceId: w.workspaceId,
        role: 'owner',
      });
      const { id } = await hook(w);
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      await delivery.run();
      const hidden = uuid7();
      await pushAs(w, second, 'issue.create', { id: hidden, project_id: w.secret.id, title: 'While it was off' });

      const on = await app.get(WebhookService).update(second, id, { enabled: true, confirmedUrl: await urlOf(id) });
      expect(on).toMatchObject({ enabled: true, disabledReason: null, createdById: second });
      // The former creator is a member outside the private project: the new one is an owner and sees it.
      const issueId = uuid7();
      await pushAs(w, second, 'issue.create', { id: issueId, project_id: w.secret.id, title: 'Secret plans' });
      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 0, queued: 1, attempted: 1 });
      expect(payloadOf()).toMatchObject({ data: { issue: { id: issueId, title: 'Secret plans' } } });
      expect(hits).toHaveLength(1);
    });

    // The job reads the webhook, asks whether its creator is an owner, and turns it off. A take-over that commits
    // between the two must win. `before` is how many of those questions come first in the run.
    it.each([
      ['at the start of a run', 0],
      // Two people answer for it, so each check asks twice.
      ['at an attempt', 2],
    ])('does not turn off a webhook that was taken over after the job read it, %s (#527)', async (_, before) => {
      const w = await world();
      const { userId: second } = await createWorkspaceMember(database.db, {
        workspaceId: w.workspaceId,
        role: 'owner',
      });
      // The new maker had set its address and secret: nothing of the old maker's is left to answer for.
      const { id } = await hook(w, { urlSetBy: second, secretSetBy: second });
      await newIssue(w);
      const permissions = app.get(PermissionService);
      const ask = permissions.findMembership.bind(permissions);
      const spy = vi.spyOn(permissions, 'findMembership');
      for (let call = 0; call < before; call++) spy.mockImplementationOnce(ask);
      spy.mockImplementationOnce(async (client, actor) => {
        await database.db
          .update(workspaceMember)
          .set({ role: 'member' })
          .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
        const membership = await ask(client, actor);
        await app.get(WebhookService).takeOver(second, id);
        return membership;
      });
      const mails = sentEmails(app).length;
      try {
        expect(await delivery.run()).toMatchObject({ creatorsDisabled: 0 });
      } finally {
        spy.mockRestore();
      }
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: true, disabledReason: null, createdBy: second });
      expect(sentEmails(app)).toHaveLength(mails);
      // The event is still sent: at once, or when the lease of the attempt that was given up runs out.
      later(WEBHOOK_LEASE_SECONDS);
      await delivery.run();
      expect(hits).toHaveLength(1);
    });

    it('turns a webhook off when its creator has left the workspace', async () => {
      const w = await world();
      const { id } = await hook(w);
      await database.db
        .update(workspaceMember)
        .set({ removedAt: now })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      await delivery.run();
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_CREATOR_NOT_OWNER });
    });

    it('stops at the attempt when the creator was demoted after the event was queued', async () => {
      const w = await world();
      const { id } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      await newIssue(w);
      await delivery.run(); // attempt 1, failed; attempt 2 is queued for a minute from now
      expect(hits).toHaveLength(1);
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      later(60);
      await delivery.run();
      expect(hits).toHaveLength(1);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row?.enabled).toBe(false);
      expect((await rows(id)).every((delivered) => delivered.nextAttemptAt === null)).toBe(true);
    });

    it('turns a webhook off when its secret can no longer be read, and sends nothing', async () => {
      const w = await world();
      const { id } = await hook(w);
      // As after a change of SIGN_IN_CODE_SECRET: the stored bytes do not open with the key.
      const otherKey = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: 'another-secret-another-secret-123456' });
      await database.db
        .update(webhook)
        .set({ secretEncrypted: encryptWebhookSecret(otherKey, id, 'whsec_old') })
        .where(eq(webhook.id, id));
      await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(0);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_SECRET_UNREADABLE });
      // An owner rotates the secret and turns it back on: it works again.
      const service = app.get(WebhookService);
      await service.rotateSecret(w.owner, id);
      await service.update(w.owner, id, { enabled: true });
      await newIssue(w, w.open.id, 'After the rotation');
      await delivery.run();
      expect(types()).toEqual(['issue.created']);
    });

    const demote = (w: Pick<World, 'workspaceId'>, userId: string) =>
      database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, userId)));
    const anotherOwner = async (w: Pick<World, 'workspaceId'>) =>
      (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;

    it.each([
      ['address', (userId: string, id: string) => app.get(WebhookService).update(userId, id, { url: receiver('/b') })],
      ['secret', (userId: string, id: string) => app.get(WebhookService).rotateSecret(userId, id)],
    ])('turns it off when another owner who set its %s is no longer an owner', async (_, set) => {
      const w = await world();
      const second = await anotherOwner(w);
      const { id } = await hook(w);
      await set(second, id);
      await demote(w, second);
      await newIssue(w);

      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 1, attempted: 0 });
      expect(hits).toHaveLength(0);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_EDITOR_NOT_OWNER });
      // The maker turns it on again and answers for it: it stays on, and is still theirs.
      const on = await app.get(WebhookService).update(w.owner, id, { enabled: true, confirmedUrl: await urlOf(id) });
      expect(on).toMatchObject({ enabled: true, createdById: w.owner });
      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 0 });
    });

    it('does not count an owner who sent the address it already has, and still counts its maker', async () => {
      const w = await world();
      const second = await anotherOwner(w);
      const { id } = await hook(w);
      await app.get(WebhookService).update(second, id, { url: receiver() });
      await demote(w, second);
      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 0 });

      const third = await anotherOwner(w);
      await app.get(WebhookService).rotateSecret(third, id);
      await demote(w, w.owner);
      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 1 });
    });

    it('keeps its maker answerable for the address after another owner takes it over', async () => {
      const w = await world();
      const second = await anotherOwner(w);
      const service = app.get(WebhookService);
      const { webhook: made } = await service.create(w.owner, { url: receiver(), events: ['issue.created'] });
      await service.takeOver(second, made.id);
      await newIssue(w);
      await demote(w, w.owner);

      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 1, attempted: 0 });
      expect(hits).toHaveLength(0);
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, made.id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_EDITOR_NOT_OWNER });
    });

    it('does not stand in at a take-over for a former owner who set the address: turning it on does', async () => {
      const w = await world();
      const second = await anotherOwner(w);
      const third = await anotherOwner(w);
      const service = app.get(WebhookService);
      const { id } = await hook(w);
      await service.update(second, id, { url: receiver('/b') });
      await service.rotateSecret(second, id);
      await service.update(w.owner, id, { enabled: false });
      await demote(w, second);

      const taken = await service.takeOver(third, id);
      expect(taken).toMatchObject({ createdById: third, urlSetById: second, signingKeySetById: second });
      const on = await service.update(third, id, { enabled: true, confirmedUrl: await urlOf(id) });
      expect(on).toMatchObject({ enabled: true, urlSetById: third, signingKeySetById: third });
    });

    it('keeps the maker of a webhook with no setters recorded answerable after a take-over', async () => {
      const w = await world();
      const second = await anotherOwner(w);
      // As an API from before migration 0033 makes one.
      const { id } = await hook(w);
      const taken = await app.get(WebhookService).takeOver(second, id);
      expect(taken).toMatchObject({ createdById: second, urlSetById: w.owner, signingKeySetById: w.owner });
      await newIssue(w);
      await demote(w, w.owner);

      expect(await delivery.run()).toMatchObject({ creatorsDisabled: 1, attempted: 0 });
      const [row] = await database.db.select().from(webhook).where(eq(webhook.id, id));
      expect(row).toMatchObject({ enabled: false, disabledReason: REASON_EDITOR_NOT_OWNER });
    });
  });

  describe('who the webhook acts as: visibility and team scope', () => {
    it('sends an event about a private project to an owner, who sees every project', async () => {
      const w = await world();
      await hook(w);
      await newIssue(w, w.secret.id, 'Secret plans');
      await delivery.run();
      expect(types()).toEqual(['issue.created']);
    });

    it('a webhook of a team gets that team only', async () => {
      const w = await world();
      const otherTeam = await createTeam(database.db, { workspaceId: w.workspaceId });
      const elsewhere = await createProject(database.db, { teamId: otherTeam.id, name: 'Elsewhere' });
      await hook(w, { teamId: w.team.id });
      await newIssue(w, w.open.id, 'In the team');
      await newIssue(w, elsewhere.id, 'In another team');
      await delivery.run();
      expect(hits).toHaveLength(1);
      expect(payloadOf().data.issue.title).toBe('In the team');
    });

    it('a webhook of a team also learns that an issue left it, and nothing of other teams', async () => {
      const w = await world();
      const otherTeam = await createTeam(database.db, { workspaceId: w.workspaceId });
      const elsewhere = await createProject(database.db, { teamId: otherTeam.id, name: 'Elsewhere' });
      await hook(w, { teamId: w.team.id, events: ['issue.moved'] });
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: elsewhere.id });
      await newIssue(w, elsewhere.id, 'Born elsewhere'); // an event of another team, not asked for here either
      await delivery.run();
      expect(types()).toEqual(['issue.moved']);
      expect(payloadOf().data.issue.id).toBe(issueId);
    });

    it('does not send a comment to a team webhook when the issue left the team between the two reads', async () => {
      const w = await world();
      const otherTeam = await createTeam(database.db, { workspaceId: w.workspaceId });
      const elsewhere = await createProject(database.db, { teamId: otherTeam.id, name: 'Elsewhere' });
      await hook(w, { teamId: w.team.id, events: ['comment.created'] });
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'comment.create', { id: uuid7(), issue_id: issueId, body: 'Hello' });
      const reader = app.get(IssueReader);
      const read = reader.commentNow.bind(reader);
      const spy = vi.spyOn(reader, 'commentNow').mockImplementationOnce(async (...args) => {
        await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: elsewhere.id });
        return read(...args);
      });
      try {
        await delivery.run();
      } finally {
        spy.mockRestore();
      }
      expect(hits).toHaveLength(0);
    });

    /** A second team with a project, in the same workspace. */
    async function elsewhere(w: World) {
      const team = await createTeam(database.db, { workspaceId: w.workspaceId });
      return { team, project: await createProject(database.db, { teamId: team.id }) };
    }
    const move = (w: World, issueId: string, projectId: string) =>
      pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: projectId });
    const say = async (w: World, issueId: string, body: string) => {
      const id = uuid7();
      await pushAs(w, w.owner, 'comment.create', { id, issue_id: issueId, body });
      return id;
    };
    const retitle = (w: World, issueId: string, title: string) =>
      pushAs(w, w.owner, 'issue.set_title', { issue_id: issueId, title });
    const received = (path: string) => hits.filter((hit) => hit.url === path).map((hit) => JSON.parse(hit.body));
    const typesAt = (path: string) =>
      received(path)
        .map((payload) => payload.type)
        .sort();

    it('scopes each event by the team the issue was in then, across two moves', async () => {
      const w = await world();
      const b = await elsewhere(w);
      const c = await elsewhere(w);
      const inA = await hook(w, { teamId: w.team.id, url: receiver('/a') });
      const inB = await hook(w, { teamId: b.team.id, url: receiver('/b') });
      const inC = await hook(w, { teamId: c.team.id, url: receiver('/c') });
      const issueId = await newIssue(w);
      await say(w, issueId, 'Written in A');
      await move(w, issueId, b.project.id);
      await say(w, issueId, 'Written in B');
      await retitle(w, issueId, 'Named in B');
      await move(w, issueId, c.project.id);
      await say(w, issueId, 'Written in C');
      await delivery.run();

      // What was queued is what happened while the issue was in the team, and the moves out of it. By the time of the
      // request the issue is in C, so of A and B only the move that took it out is still sent.
      const queued = async (id: string) =>
        (await rows(id)).map((row) => `${row.eventType} ${row.error ?? 'sent'}`).sort();
      expect(await queued(inA.id)).toEqual([
        'comment.created skipped:left_team',
        'issue.created skipped:left_team',
        'issue.moved sent',
      ]);
      expect(await queued(inB.id)).toEqual([
        'comment.created skipped:left_team',
        'issue.moved sent',
        'issue.moved skipped:left_team',
        'issue.updated skipped:left_team',
      ]);
      expect(await queued(inC.id)).toEqual(['comment.created sent', 'issue.moved sent']);
      expect(typesAt('/a')).toEqual(['issue.moved']);
      expect(typesAt('/b')).toEqual(['issue.moved']);
      expect(typesAt('/c')).toEqual(['comment.created', 'issue.moved']);
      // The move out carries the issue's id and the last key it had with the team, and no text.
      expect(received('/a')[0].data).toEqual({
        issue: { id: issueId, key: `${w.open.prefix}-1` },
        moved: { from: `${w.open.prefix}-1`, to: null },
      });
      expect(received('/b')[0].data).toEqual({
        issue: { id: issueId, key: `${b.project.prefix}-1` },
        moved: { from: `${b.project.prefix}-1`, to: null },
      });
    });

    it('checks the team again at a retry and at a redelivery: what left the team is not sent', async () => {
      const w = await world();
      const b = await elsewhere(w);
      const { id: webhookId } = await hook(w, { teamId: w.team.id, events: ['issue.created', 'comment.created'] });
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      const issueId = await newIssue(w, w.open.id, 'Before the move');
      const commentId = await say(w, issueId, 'Before the move');
      await delivery.run();
      expect(hits).toHaveLength(2);

      await move(w, issueId, b.project.id);
      await retitle(w, issueId, 'Added after the move');
      await pushAs(w, w.owner, 'comment.edit', { comment_id: commentId, body: 'Added after the move' });
      hits.length = 0;
      answer = (_, response) => {
        response.statusCode = 200;
        response.end();
      };
      later(60);
      await delivery.run();
      expect(hits).toHaveLength(0);
      const retried = (await rows(webhookId)).filter((row) => row.attempt === 2);
      expect(retried.map((row) => row.error)).toEqual(['skipped:left_team', 'skipped:left_team']);

      const created = (await rows(webhookId)).find((row) => row.eventType === 'issue.created');
      await app.get(WebhookManual).redeliver(w.owner, webhookId, created?.id ?? '');
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect((await rows(webhookId)).find((row) => row.origin === 'redeliver')?.error).toBe('skipped:left_team');
    });

    it('sends nothing of another team once a webhook was narrowed, retries and redeliveries included', async () => {
      const w = await world();
      const b = await elsewhere(w);
      const { id: webhookId } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      await app.get(WebhookService).update(w.owner, webhookId, { teamId: b.team.id });
      hits.length = 0;
      answer = (_, response) => {
        response.statusCode = 200;
        response.end();
      };
      later(60);
      await delivery.run();
      const [first] = await rows(webhookId);
      await app.get(WebhookManual).redeliver(w.owner, webhookId, first?.id ?? '');
      await delivery.run();
      expect(hits).toHaveLength(0);
      // The waiting retry was dropped with the change of team, and the redelivery is checked against the new one.
      expect((await rows(webhookId)).slice(1).map((row) => row.error)).toEqual([
        'skipped:team_changed',
        'skipped:not_visible',
      ]);
    });

    it('leaves out a relation and an old parent that are of another team', async () => {
      const w = await world();
      const b = await elsewhere(w);
      const near = await newIssue(w, w.open.id, 'Near');
      const far = await newIssue(w, b.project.id, 'Far away');
      const parent = await newIssue(w, w.open.id, 'Parent');
      const issueId = await newIssue(w);
      for (const other of [near, far]) {
        await pushAs(w, w.owner, 'issue_relation.add', { issue_id: issueId, related_issue_id: other, type: 'related' });
      }
      await pushAs(w, w.owner, 'issue.set_parent', { issue_id: issueId, parent_id: parent });
      await hook(w, { teamId: w.team.id, url: receiver('/a') });
      await hook(w, { teamId: b.team.id, url: receiver('/b') });
      await retitle(w, issueId, 'Renamed');
      await delivery.run();
      expect(received('/a')[0].data.issue.relations.map((entry: { issue: { id: string } }) => entry.issue.id)).toEqual([
        near,
      ]);

      hits.length = 0;
      await move(w, issueId, b.project.id);
      await delivery.run();
      expect(typesAt('/b')).toEqual(['issue.moved', 'issue.updated']);
      expect(JSON.stringify(received('/b'))).not.toContain(parent);
      expect(JSON.stringify(received('/b'))).not.toContain(near);
    });

    it('builds nothing for an issue its creator cannot see: a member made creator, an issue of a private project', async () => {
      const w = await world();
      const secretIssue = await newIssue(w, w.secret.id, 'Secret plans');
      const payloads = app.get(WebhookPayloads);
      const [event] = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, secretIssue));
      if (!event) throw new Error('no entry');
      const source = {
        id: event.id,
        type: 'issue.created' as const,
        kind: event.kind,
        issueId: secretIssue,
        commentId: null,
        data: {},
        actorId: event.actorId,
        seq: null,
        createdAt: event.createdAt,
      };
      // The owner reads it, the member (in the team, not in the private project) does not: nothing of it is built.
      expect(await payloads.build(w.owner, w.workspaceId, source)).toHaveProperty('payload');
      expect(await payloads.build(w.member, w.workspaceId, source)).toEqual({ skipped: 'not_visible' });
      expect(await payloads.build((await createUser(database.db)).id, w.workspaceId, source)).toEqual({
        skipped: 'not_visible',
      });
    });

    it('a comment of a private issue is not built for someone who cannot see the issue either', async () => {
      const w = await world();
      const secretIssue = await newIssue(w, w.secret.id, 'Secret plans');
      const written = await createComment(database.db, { issueId: secretIssue, authorId: w.owner, body: 'Top secret' });
      const [event] = await database.db.select().from(activityEvent).where(eq(activityEvent.commentId, written.id));
      if (!event) throw new Error('no entry');
      const source = {
        id: event.id,
        type: 'comment.created' as const,
        kind: event.kind,
        issueId: secretIssue,
        commentId: written.id,
        data: {},
        actorId: event.actorId,
        seq: null,
        createdAt: event.createdAt,
      };
      const built = await app.get(WebhookPayloads).build(w.owner, w.workspaceId, source);
      expect(JSON.stringify(built)).toContain('Top secret');
      const hidden = await app.get(WebhookPayloads).build(w.member, w.workspaceId, source);
      expect(hidden).toEqual({ skipped: 'not_visible' });
      expect(JSON.stringify(hidden)).not.toContain('Top secret');
      expect(JSON.stringify(hidden)).not.toContain('Secret plans');
      expect(await database.db.select().from(comment)).not.toHaveLength(0);
    });

    it('a webhook made by an owner who is then demoted delivers nothing about private projects they cannot see', async () => {
      const w = await world();
      // The creator is an owner when the webhook is made and when the private issue is written: both queued.
      const { id } = await hook(w, { createdBy: w.owner });
      await newIssue(w, w.secret.id, 'Secret plans');
      await pushAs(w, w.owner, 'comment.create', {
        id: uuid7(),
        issue_id: await newIssue(w, w.secret.id, 'More secret plans'),
        body: 'Top secret',
      });
      await as(app, w.owner).get('/api/auth/me'); // the owner is a real, signed-in person
      // Demoted to a member of the team: they no longer see the private project, and no longer own the webhook.
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      await delivery.run();
      later(3600);
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect(JSON.stringify(hits)).not.toContain('Secret plans');
      expect(await rows(id)).toHaveLength(0);
    });
  });

  describe('the SSRF guard in the delivery', () => {
    it('refuses a receiver at a private address, retries it by the schedule and never connects', async () => {
      const w = await world();
      strictSender = true; // the rules of production
      const { id } = await hook(w, { url: `http://127.0.0.1:${port}/private` });
      await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(0);
      const all = await rows(id);
      expect(all).toHaveLength(2);
      expect(all[0]).toMatchObject({
        attempt: 1,
        statusCode: null,
        error: 'blocked:address_not_allowed',
        deliveredAt: null,
      });
      expect(all[1]).toMatchObject({ attempt: 2, nextAttemptAt: new Date(now.getTime() + 60_000) });
    });

    it.each([
      ['the metadata service', 'http://169.254.169.254/latest/meta-data/'],
      ['a private address', 'http://10.1.2.3/hook'],
      ['a Railway internal name', 'http://api.railway.internal/hook'],
      ['an IPv4-mapped IPv6 address of a private one', 'http://[::ffff:10.0.0.1]/hook'],
    ])('refuses %s even where loopback is allowed, and sends nothing', async (_, url) => {
      const w = await world();
      const { id } = await hook(w, { url });
      await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(0);
      const [first] = await rows(id);
      expect(first?.error).toMatch(/^blocked:/);
      expect(first?.statusCode).toBeNull();
    });

    it('never writes the secret, the signature or the answer into a delivery row, the log or an email', async () => {
      const w = await world();
      const { id, secret } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end(`whsec_leak ${secret}`);
      };
      await newIssue(w);
      await delivery.run();
      const all = JSON.stringify(await rows(id));
      expect(all).not.toContain(secret);
      expect(all).not.toContain('whsec_');
      expect(all).not.toContain('v1=');
      expect(all).not.toContain('leak');
    });
  });

  describe('one request at a time per webhook', () => {
    it('sends the events of a webhook one after the other, and different webhooks at the same time', async () => {
      const w = await world();
      const first = await hook(w, { url: receiver('/one') });
      const second = await hook(w, { url: receiver('/two') });
      answer = async (_, response) => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        response.statusCode = 200;
        response.end();
      };
      for (let index = 0; index < 3; index++) await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(6);
      expect(hits.filter((hit) => hit.url === '/one')).toHaveLength(3);
      expect(hits.filter((hit) => hit.url === '/two')).toHaveLength(3);
      // Never two requests of one webhook together, but the two webhooks were in flight together.
      expect(maxInFlight).toBe(2);
      expect((await rows(first.id)).every((row) => row.deliveredAt !== null)).toBe(true);
      expect((await rows(second.id)).every((row) => row.deliveredAt !== null)).toBe(true);
    });

    it('sends a long backlog of one webhook in turns of a few, all within one run', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created'] });
      for (let index = 0; index < WEBHOOK_ATTEMPTS_PER_VISIT * 2 + 2; index++) await newIssue(w);
      expect(await delivery.run()).toMatchObject({
        queued: WEBHOOK_ATTEMPTS_PER_VISIT * 2 + 2,
        attempted: WEBHOOK_ATTEMPTS_PER_VISIT * 2 + 2,
      });
      expect((await rows(id)).every((row) => row.deliveredAt !== null)).toBe(true);
      expect(maxInFlight).toBe(1);
    });

    it('does not let a leased row be sent twice', async () => {
      const w = await world();
      const { id } = await hook(w);
      await newIssue(w);
      answer = async (_, response) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        response.statusCode = 200;
        response.end();
      };
      await Promise.all([delivery.run(), delivery.run()]);
      expect(hits).toHaveLength(1);
      expect((await rows(id))[0]?.deliveredAt).not.toBeNull();
    });
  });

  describe('a receiver that answers 429 (#584)', () => {
    const hookRow = async (id: string) => (await database.db.select().from(webhook).where(eq(webhook.id, id)))[0];

    it('gets every event, on the first attempt, at the pace its Retry-After sets', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created'] });
      // Two requests a minute of the test clock.
      let window = now.getTime();
      let taken = 0;
      answer = (_, response) => {
        if (now.getTime() - window >= 60_000) {
          window = now.getTime();
          taken = 0;
        }
        if (++taken > 2) {
          response.writeHead(429, { 'Retry-After': '60' }).end();
          return;
        }
        response.statusCode = 204;
        response.end();
      };
      for (let index = 0; index < 7; index++) await newIssue(w);

      await delivery.run();
      // The third request was refused, and nothing was sent after it.
      expect(hits).toHaveLength(3);
      const refused = (await rows(id)).find((row) => row.statusCode === 429);
      expect(refused).toMatchObject({
        attempt: 1,
        error: 'http_429',
        deliveredAt: null,
        // Still due when it first was: the webhook's wait is what keeps it back.
        nextAttemptAt: START,
      });
      expect(await hookRow(id)).toMatchObject({ heldUntil: new Date(now.getTime() + 60_000), consecutiveFailures: 0 });
      later(59);
      await delivery.run();
      expect(hits).toHaveLength(3);

      for (let round = 0; round < 6; round++) {
        later(61);
        await delivery.run();
      }
      const all = await rows(id);
      expect(all).toHaveLength(7);
      expect(all.every((row) => row.deliveredAt !== null && row.attempt === 1)).toBe(true);
      expect(await hookRow(id)).toMatchObject({ enabled: true, heldUntil: null, limitedSince: null });
    });

    it('without a Retry-After waits longer each time, and after 24 hours counts the 429 as a failure', async () => {
      const w = await world();
      const { id } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 429;
        response.end();
      };
      await newIssue(w);
      const waited: number[] = [];
      for (let round = 0; round < 4; round++) {
        await delivery.run();
        const held = (await hookRow(id))?.heldUntil?.getTime() ?? 0;
        waited.push((held - now.getTime()) / 1000);
        now = new Date(held);
      }
      expect(waited).toEqual([30, 30, 60, 120]);
      expect((await rows(id)).map((row) => row.attempt)).toEqual([1]);

      now = new Date(START.getTime() + 24 * 3600 * 1000);
      await delivery.run();
      expect((await rows(id)).map((row) => [row.attempt, row.error])).toEqual([
        [1, 'http_429'],
        [2, null],
      ]);
      expect((await hookRow(id))?.heldUntil).toEqual(new Date(now.getTime() + 3600_000));
    });

    it('sends the refused event first when the wait is over, and at once to a new address', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created'] });
      let limited = true;
      answer = (_, response) => {
        response.writeHead(limited ? 429 : 204, { 'Retry-After': '3600' }).end();
      };
      const titles = () => hits.map((_, index) => payloadOf(index).data.issue.title);
      for (const title of ['one', 'two', 'three', 'four']) await newIssue(w, w.open.id, title);
      await delivery.run();
      expect(titles()).toEqual(['one']);
      limited = false;
      later(3600);
      await delivery.run();
      expect(titles()).toEqual(['one', 'one', 'two', 'three', 'four']);

      limited = true;
      hits.length = 0;
      await newIssue(w, w.open.id, 'five');
      await delivery.run();
      limited = false;
      await app.get(WebhookService).update(w.owner, id, { url: receiver('/new') });
      await delivery.run();
      expect(hits.map((hit) => hit.url)).toEqual(['/hook', '/new']);
    });

    it('keeps to Retry-After after the 24 hours too: one request, not the whole backlog', async () => {
      const w = await world();
      const { id } = await hook(w, {
        events: ['issue.created'],
        limitedSince: new Date(START.getTime() - 25 * 3600_000),
      });
      answer = (_, response) => {
        response.writeHead(429, { 'Retry-After': '3600' }).end();
      };
      for (let index = 0; index < 4; index++) await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(1);
      expect(await hookRow(id)).toMatchObject({ heldUntil: new Date(now.getTime() + 3600_000) });
      expect((await rows(id)).filter((row) => row.attempt === 2)).toHaveLength(1);
    });

    it('starts the 24 hours again when the refused event is not sent after all', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['comment.created'] });
      const issueId = await newIssue(w);
      answer = (_, response) => {
        response.writeHead(429, { 'Retry-After': '60' }).end();
      };
      const commentId = uuid7();
      await pushAs(w, w.owner, 'comment.create', { id: commentId, issue_id: issueId, body: 'Gone soon' });
      await delivery.run();
      expect((await hookRow(id))?.limitedSince).toEqual(START);
      await pushAs(w, w.owner, 'comment.delete', { comment_id: commentId });
      later(60);
      await delivery.run();
      expect((await hookRow(id))?.limitedSince).toBeNull();

      later(3 * 24 * 3600);
      await pushAs(w, w.owner, 'comment.create', { id: uuid7(), issue_id: issueId, body: 'Days later' });
      await delivery.run();
      expect((await rows(id)).at(-1)).toMatchObject({ attempt: 1, statusCode: 429, nextAttemptAt: now });
    });

    it('still gets a test event while the others wait, and forgets the wait when its address changes', async () => {
      const w = await world();
      const { id } = await hook(w);
      answer = (hit, response) => {
        response.statusCode = hit.headers['thrustq-event'] === 'ping' ? 200 : 429;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      await app.get(WebhookManual).ping(w.owner, id);
      await delivery.run();
      expect(types()).toEqual(['issue.created', 'ping']);
      expect((await hookRow(id))?.heldUntil).not.toBeNull();

      await app.get(WebhookService).update(w.owner, id, { url: receiver('/new') });
      expect(await hookRow(id)).toMatchObject({ heldUntil: null, limitedSince: null });
    });
  });

  describe('pausing (#584)', () => {
    const pause = (w: World, id: string) => app.get(WebhookService).update(w.owner, id, { enabled: false });
    const resume = async (userId: string, id: string) =>
      app.get(WebhookService).update(userId, id, { enabled: true, confirmedUrl: await urlOf(id) });

    it('keeps what waits, not yet read from the log included, and sends it when turned on, not what happened meanwhile', async () => {
      const w = await world();
      const { id } = await hook(w);
      answer = (_, response) => {
        response.statusCode = 500;
        response.end();
      };
      const failing = await newIssue(w, w.open.id, 'Waits for a retry');
      await delivery.run();
      const unread = await newIssue(w, w.open.id, 'Not read yet');
      await pause(w, id);
      await newIssue(w, w.open.id, 'While it was off');

      hits.length = 0;
      later(3600);
      expect(await delivery.run()).toMatchObject({ queued: 0, attempted: 0 });
      expect(hits).toHaveLength(0);

      answer = (_, response) => {
        response.statusCode = 200;
        response.end();
      };
      await resume(w.owner, id);
      await delivery.run();
      expect(hits.map((_, index) => payloadOf(index).data.issue.id).sort()).toEqual([failing, unread].sort());
    });

    it('gives up what waited when another owner takes over from a maker who is no longer one', async () => {
      const w = await world();
      const { userId: second } = await createWorkspaceMember(database.db, {
        workspaceId: w.workspaceId,
        role: 'owner',
      });
      const { id } = await hook(w);
      await newIssue(w);
      await pause(w, id);
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      await resume(second, id);
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect(await rows(id)).toMatchObject([{ nextAttemptAt: null, error: 'skipped:webhook_disabled' }]);
    });
  });

  describe('another team (#584)', () => {
    it('drops what waited for the old one, paused or not, and keeps it for the whole workspace', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const service = app.get(WebhookService);
      const { id } = await hook(w, { teamId: w.team.id, events: ['issue.created'] });
      await newIssue(w);
      await service.update(w.owner, id, { enabled: false });
      await service.update(w.owner, id, { teamId: other.id, url: receiver('/other') });
      await service.update(w.owner, id, { enabled: true });
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect(await rows(id)).toMatchObject([{ nextAttemptAt: null, error: 'skipped:team_changed' }]);

      const wider = await hook(w, { teamId: w.team.id, events: ['issue.created'] });
      await newIssue(w);
      await service.update(w.owner, wider.id, { enabled: false });
      await service.update(w.owner, wider.id, { teamId: null });
      await service.update(w.owner, wider.id, { enabled: true });
      await delivery.run();
      expect(hits).toHaveLength(1);
    });

    it('says why a refused event was dropped, and takes the same team in upper case for the same', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const service = app.get(WebhookService);
      const { id } = await hook(w, { teamId: w.team.id, events: ['issue.created'] });
      answer = (_, response) => {
        response.writeHead(429, { 'Retry-After': '60' }).end();
      };
      await newIssue(w);
      await delivery.run();

      await service.update(w.owner, id, { teamId: w.team.id.toUpperCase() });
      expect(await rows(id)).toMatchObject([{ error: 'http_429', nextAttemptAt: START }]);

      await service.update(w.owner, id, { teamId: other.id });
      expect(await rows(id)).toMatchObject([{ error: 'skipped:team_changed', nextAttemptAt: null }]);
    });

    it('does not send what waited about an issue that has since left the team, but does send that it left', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const elsewhere = await createProject(database.db, { teamId: other.id, name: 'Elsewhere' });
      const service = app.get(WebhookService);
      const paused = await hook(w, { teamId: w.team.id, events: ['issue.created'] });
      const issueId = await newIssue(w);
      await service.update(w.owner, paused.id, { enabled: false });
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: elsewhere.id });
      await pushAs(w, w.owner, 'issue.set_title', { issue_id: issueId, title: 'Named elsewhere' });
      await service.update(w.owner, paused.id, { enabled: true });
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect(await rows(paused.id)).toMatchObject([{ nextAttemptAt: null, error: 'skipped:left_team' }]);

      // The move that takes an issue out is what tells the receiver, also when it is sent late.
      const moves = await hook(w, { teamId: w.team.id, events: ['issue.moved'] });
      const second = await newIssue(w);
      await pushAs(w, w.owner, 'issue.move', { issue_id: second, project_id: elsewhere.id });
      await delivery.run();
      expect(types()).toEqual(['issue.moved']);
      expect((await rows(moves.id))[0]?.deliveredAt).not.toBeNull();
    });

    it.each([
      ['paused, given another team and another address', true],
      ['paused only', false],
    ])('%s between the claim and the request sends nothing then', async (_, rescoped) => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const service = app.get(WebhookService);
      const { id } = await hook(w, { teamId: w.team.id, events: ['issue.created'] });
      await newIssue(w);
      const internals = delivery as unknown as { claim(webhookId: string): Promise<unknown> };
      const claim = internals.claim.bind(delivery);
      const spy = vi.spyOn(internals, 'claim').mockImplementationOnce(async (webhookId) => {
        const claimed = await claim(webhookId);
        await service.update(w.owner, id, {
          enabled: false,
          ...(rescoped && { teamId: other.id, url: receiver('/other') }),
        });
        return claimed;
      });
      try {
        await delivery.run();
        await delivery.idle();
      } finally {
        spy.mockRestore();
      }
      expect(hits).toHaveLength(0);
      expect(await rows(id)).toMatchObject([
        rescoped ? { nextAttemptAt: null, error: 'skipped:team_changed' } : { nextAttemptAt: START, error: null },
      ]);
      await service.update(w.owner, id, { enabled: true });
      await delivery.run();
      // Dropped with the team; after a pause alone it is still there to send.
      expect(hits).toHaveLength(rescoped ? 0 : 1);
    });

    it('does not retry an event whose webhook was given another team during the request', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const { id } = await hook(w, { teamId: w.team.id });
      answer = async (_, response) => {
        await app.get(WebhookService).update(w.owner, id, { teamId: other.id });
        response.statusCode = 500;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      expect(await rows(id)).toMatchObject([{ attempt: 1, nextAttemptAt: null }]);
    });
  });

  describe('giving up what waited (#584)', () => {
    /** A webhook with one event waiting, turned off with `reason` (null: paused by an owner). */
    async function waitingAndOff(w: World, reason: string | null) {
      const { id } = await hook(w, { events: ['issue.created'] });
      await newIssue(w);
      await app.get(WebhookService).update(w.owner, id, { enabled: false });
      await database.db.update(webhook).set({ disabledReason: reason }).where(eq(webhook.id, id));
      return id;
    }

    it('happens at a take-over, before the webhook is turned on', async () => {
      const w = await world();
      const { userId: second } = await createWorkspaceMember(database.db, {
        workspaceId: w.workspaceId,
        role: 'owner',
      });
      const id = await waitingAndOff(w, null);
      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
      await app.get(WebhookService).takeOver(second, id);
      expect(await rows(id)).toMatchObject([{ nextAttemptAt: null, error: 'skipped:webhook_disabled' }]);
    });

    it('happens when a webhook the server turned off is turned on, for a row that was left waiting', async () => {
      const w = await world();
      const id = await waitingAndOff(w, reasonTooManyFailures(WEBHOOK_FAILURE_LIMIT));
      await app.get(WebhookService).update(w.owner, id, { enabled: true });
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect(await rows(id)).toMatchObject([{ nextAttemptAt: null, error: 'skipped:webhook_disabled' }]);
    });
  });

  /** A second API instance on the same database: its own lanes, and the same job. */
  const instance = () =>
    new WebhookDelivery(
      app.get(Database),
      app.get(PermissionService),
      app.get(WebhookPayloads),
      app.get(MailService),
      app.get(Jobs),
      clock,
      KEY,
      app.get(WEBHOOK_SENDER),
      app.get(CONFIG),
    );

  /** A receiver that answers only when the test says so. */
  function holdAnswers() {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    answer = async (_, response) => {
      await released;
      response.statusCode = 200;
      response.end();
    };
    return release;
  }

  /**
   * Waits for the `count`th request to arrive. A run ends after its budget of real time, which on a busy machine can be
   * before the request it started is here.
   */
  const arrived = (count: number) => expect.poll(() => hits.length, { timeout: 30_000 }).toBe(count);

  describe('lanes (#584)', () => {
    it('keeps sending a backlog after the run has ended', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created'] });
      answer = async (_, response) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        response.statusCode = 200;
        response.end();
      };
      for (let index = 0; index < 12; index++) await newIssue(w);
      delivery.runBudgetMs = 1;
      await delivery.run();
      expect(hits.length).toBeLessThan(12);
      await delivery.idle();
      expect(hits).toHaveLength(12);
      expect((await rows(id)).every((row) => row.deliveredAt !== null)).toBe(true);
      expect(maxInFlight).toBe(1);
    });

    it('does not make a webhook wait for more slow ones than there are lanes', async () => {
      const w = await world();
      const events = ['issue.created' as const];
      for (let index = 0; index < WEBHOOK_SLOW_LANES + 3; index++) {
        await hook(w, { url: receiver(`/slow-${index}`), slow: true, events });
      }
      await hook(w, { url: receiver('/healthy'), events });
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      answer = async (hit, response) => {
        if (hit.url !== '/healthy') await released;
        response.statusCode = 200;
        response.end();
      };
      await newIssue(w);
      // The slow ones are held, so no run can wait them out.
      delivery.runBudgetMs = 1;
      const healthy = () => hits.filter((hit) => hit.url === '/healthy');
      try {
        await delivery.run();
        await arrived(WEBHOOK_SLOW_LANES + 1);
        expect(healthy()).toHaveLength(1);
        await newIssue(w);
        await delivery.run();
        await arrived(WEBHOOK_SLOW_LANES + 2);
        expect(healthy()).toHaveLength(2);
      } finally {
        release();
      }
      await delivery.idle();
      expect(hits).toHaveLength((WEBHOOK_SLOW_LANES + 4) * 2);
    });

    it('does not claim a webhook that another instance took after this one saw it due', async () => {
      const w = await world();
      const { id } = await hook(w, { sendingUntil: new Date(now.getTime() + WEBHOOK_LEASE_SECONDS * 1000) });
      await newIssue(w);
      const stale = instance();
      // What it read just before the other took the lease.
      vi.spyOn(stale as unknown as { due(): Promise<unknown> }, 'due').mockResolvedValue([{ id, slow: false }]);
      await stale.run();
      await stale.idle();
      expect(hits).toHaveLength(0);
    });

    it('keeps another instance away from a webhook it is sending for', async () => {
      const w = await world();
      await hook(w, { events: ['issue.created'] });
      const release = holdAnswers();
      await newIssue(w);
      delivery.runBudgetMs = 200;
      const second = instance();
      second.runBudgetMs = 200;
      try {
        await delivery.run();
        await arrived(1);
        await newIssue(w);
        await second.run();
        expect(hits).toHaveLength(1);
      } finally {
        release();
      }
      await Promise.all([delivery.idle(), second.idle()]);
      expect(hits).toHaveLength(2);
      expect(maxInFlight).toBe(1);
    });

    it('finishes the request in flight when the API stops, and starts no other', async () => {
      const w = await world();
      await hook(w, { events: ['issue.created'] });
      const release = holdAnswers();
      for (let index = 0; index < 3; index++) await newIssue(w);
      const stopping = instance();
      stopping.runBudgetMs = 200;
      let stopped = false;
      let done: Promise<void> = Promise.resolve();
      try {
        await stopping.run();
        await arrived(1);
        done = stopping.onModuleDestroy().then(() => {
          stopped = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(stopped).toBe(false);
      } finally {
        release();
      }
      await done;
      await stopping.idle();
      expect(hits).toHaveLength(1);
    });

    it('gives a slow webhook one request a turn, and every slow one its turn', async () => {
      const w = await world();
      for (let index = 0; index <= WEBHOOK_SLOW_LANES; index++) {
        await hook(w, { url: receiver(`/slow-${index}`), slow: true, events: ['issue.created'] });
      }
      // Every request is a slow one, and is answered only when the test says, so one lane comes free at a time.
      delivery.slowMs = 0;
      delivery.runBudgetMs = 1;
      const held: (() => void)[] = [];
      let holding = true;
      answer = async (_, response) => {
        if (holding) await new Promise<void>((resolve) => held.push(resolve));
        response.statusCode = 200;
        response.end();
      };
      for (let index = 0; index < 2; index++) await newIssue(w);
      try {
        await delivery.run();
        await arrived(WEBHOOK_SLOW_LANES);
        // The lane that comes free goes to the webhook that had no turn, not to the second request of the one in it.
        held.shift()?.();
        await arrived(WEBHOOK_SLOW_LANES + 1);
        expect(new Set(hits.map((hit) => hit.url)).size).toBe(WEBHOOK_SLOW_LANES + 1);
      } finally {
        holding = false;
        for (const release of held.splice(0)) release();
      }
      await delivery.idle();
      expect(hits).toHaveLength((WEBHOOK_SLOW_LANES + 1) * 2);
    });

    it('sends a test event before the events that wait', async () => {
      const w = await world();
      const { id } = await hook(w, {
        events: ['issue.created'],
        sendingUntil: new Date(now.getTime() + WEBHOOK_LEASE_SECONDS * 1000),
      });
      for (let index = 0; index < 2; index++) await newIssue(w);
      await delivery.run();
      later(1);
      await app.get(WebhookManual).ping(w.owner, id);
      later(WEBHOOK_LEASE_SECONDS);
      await delivery.run();
      expect(types()).toEqual(['ping', 'issue.created', 'issue.created']);
    });

    it('learns which webhook is slow from its requests, and gives it one request a turn', async () => {
      const w = await world();
      const { id } = await hook(w, { events: ['issue.created'] });
      delivery.slowMs = 20;
      answer = async (_, response) => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        response.statusCode = 200;
        response.end();
      };
      await newIssue(w);
      await delivery.run();
      expect((await database.db.select().from(webhook).where(eq(webhook.id, id)))[0]?.slow).toBe(true);
    });

    it('sends nothing for a webhook another instance is sending for, until its lease runs out', async () => {
      const w = await world();
      await hook(w, { sendingUntil: new Date(now.getTime() + WEBHOOK_LEASE_SECONDS * 1000) });
      await newIssue(w);
      await delivery.run();
      expect(hits).toHaveLength(0);
      later(WEBHOOK_LEASE_SECONDS);
      await delivery.run();
      expect(hits).toHaveLength(1);
    });
  });

  describe('the order and the maker of a change (#584)', () => {
    it('numbers events in the order of their changes, on a retry too, and names who made each', async () => {
      const w = await world();
      const { userId: second } = await createWorkspaceMember(database.db, {
        workspaceId: w.workspaceId,
        role: 'owner',
      });
      await hook(w);
      let calls = 0;
      answer = (_, response) => {
        response.statusCode = ++calls === 1 ? 500 : 200;
        response.end();
      };
      const issueId = await newIssue(w);
      await pushAs(w, second, 'issue.set_status', { issue_id: issueId, status: 'done' });
      await delivery.run();
      later(60);
      await delivery.run();
      const payloads = hits.map((_, index) => payloadOf(index));
      expect(payloads.map((payload) => [payload.type, payload.actor.id])).toEqual([
        ['issue.created', w.owner],
        ['issue.updated', second],
        ['issue.created', w.owner],
      ]);
      expect(payloads[0].seq).toBeLessThan(payloads[1].seq);
      expect(payloads[2].seq).toBe(payloads[0].seq);
    });

    it('times the events of one issue in the order the writes were applied, as it numbers them', async () => {
      const w = await world();
      const issueId = await newIssue(w);
      await hook(w);

      const lockWaits = async () => {
        const { rows } = await database.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows.length;
      };
      // `set_assignee` locks the project before the issue and `set_status` only shares its key: the first starts its
      // transaction first and is applied second.
      let late: Promise<unknown> | undefined;
      await database.db.transaction(async (tx) => {
        await tx.select().from(project).where(eq(project.id, w.open.id)).for('no key update');
        late = pushAs(w, w.owner, 'issue.set_assignee', { issue_id: issueId, assignee_id: w.member });
        await expect.poll(lockWaits).toBe(1);
        await pushAs(w, w.owner, 'issue.set_status', { issue_id: issueId, status: 'done' });
      });
      await late;
      await delivery.run();

      const payloads = hits.map((_, index) => payloadOf(index));
      expect(payloads.map((payload) => payload.data.changes[0].field)).toEqual(['status', 'assignee']);
      expect(payloads[0].seq).toBeLessThan(payloads[1].seq);
      expect(Date.parse(payloads[0].created_at)).toBeLessThanOrEqual(Date.parse(payloads[1].created_at));
    });

    it('sends each entry a move writes, once', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId });
      const target = await createProject(database.db, { teamId: other.id });
      const current = await createCycle(database.db, { teamId: w.team.id });
      const parent = await newIssue(w);
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'issue.set_parent', { issue_id: issueId, parent_id: parent });
      await pushAs(w, w.owner, 'issue.set_cycle', { issue_id: issueId, cycle_id: current.id });
      await hook(w);

      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: target.id });
      await delivery.run();
      await delivery.run();

      const payloads = hits.map((_, index) => payloadOf(index));
      expect(payloads.map((payload) => [payload.type, payload.data.changes?.[0].field])).toEqual([
        ['issue.updated', 'parent'],
        ['issue.updated', 'cycle'],
        ['issue.moved', undefined],
      ]);
    });

    it('sends the unassignment a move causes', async () => {
      const w = await world();
      const issueId = await newIssue(w);
      await pushAs(w, w.owner, 'issue.set_assignee', { issue_id: issueId, assignee_id: w.member });
      await hook(w);

      // The member is not one of the private project's members.
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: w.secret.id });
      await delivery.run();
      await delivery.run();

      const payloads = hits.map((_, index) => payloadOf(index));
      expect(payloads.map((payload) => [payload.type, payload.data.changes?.[0].field])).toEqual([
        ['issue.moved', undefined],
        ['issue.updated', 'assignee'],
      ]);
    });
  });

  it('does not touch updated_at of a webhook when it moves its cursor, or counts a failed event', async () => {
    const w = await world();
    const { id } = await hook(w);
    const read = async () => (await database.db.select().from(webhook).where(eq(webhook.id, id)))[0];
    const before = await read();
    await newIssue(w);
    await delivery.run(); // the cursor moves, and the event is delivered
    expect((await read())?.changeSeq).toBeGreaterThan(before?.changeSeq ?? 0);

    // An event on its last attempt, failing: the webhook counts one failed event.
    answer = (_, response) => {
      response.statusCode = 500;
      response.end();
    };
    const created = await createIssue(database.db, { projectId: w.open.id, creatorId: w.owner });
    const [entry] = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, created.id));
    await database.db.insert(webhookDelivery).values({
      webhookId: id,
      eventId: entry?.id ?? '',
      eventType: 'issue.created',
      attempt: WEBHOOK_MAX_ATTEMPTS,
      nextAttemptAt: now,
    });
    await delivery.run();
    const after = await read();
    expect(after?.consecutiveFailures).toBe(1);
    expect(after?.updatedAt).toEqual(before?.updatedAt);
  });

  it('goes on to the other webhooks when the events of one can’t be read', async () => {
    const w = await world();
    const ids = [
      (await hook(w, { url: receiver('/first'), events: ['issue.created'] })).id,
      (await hook(w, { url: receiver('/second'), events: ['issue.created'] })).id,
    ].sort();
    await newIssue(w);
    // The first one the run reads.
    const step = vi
      .spyOn(delivery as unknown as { fanOutStep(id: string): Promise<unknown> }, 'fanOutStep')
      .mockRejectedValueOnce(new Error('unreadable'));
    try {
      expect(await delivery.run()).toMatchObject({ queued: 1, attempted: 1 });
    } finally {
      step.mockRestore();
    }
    expect(await rows(ids[1] as string)).toHaveLength(1);
    // The next run reads what it missed.
    expect(await delivery.run()).toMatchObject({ queued: 1, attempted: 1 });
    expect(await rows(ids[0] as string)).toHaveLength(1);
  });

  it('writes no change of its own: delivery adds nothing to the change log', async () => {
    const w = await world();
    await hook(w);
    await newIssue(w);
    const [before] = await database.db
      .select({ lastSeq: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, w.workspaceId));
    await delivery.run();
    const [after] = await database.db
      .select({ lastSeq: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, w.workspaceId));
    expect(after?.lastSeq).toBe(before?.lastSeq);
    expect(await database.db.select().from(change).where(eq(change.workspaceId, w.workspaceId))).not.toHaveLength(0);
  });

  describe('chat formats (#707)', () => {
    const textOf = (index = 0) => payloadOf(index).text as string;
    /** A new team is private: made public here, so that only the project says what is private. */
    const openTeam = (w: World) => database.db.update(team).set({ access: 'public' }).where(eq(team.id, w.team.id));

    it('posts a message with a link, and leaves a private project out unless an owner chose it', async () => {
      const w = await world();
      await openTeam(w);
      const { id: webhookId } = await hook(w, { format: 'slack' });
      await newIssue(w, w.open.id, 'In the open');
      await newIssue(w, w.secret.id, 'zq-hidden');
      await delivery.run();

      expect(hits).toHaveLength(1);
      expect(textOf()).toContain('In the open');
      expect(textOf()).toMatch(/<https:\/\/app\.thrustq\.test\/[a-z0-9-]+\/issue\/[A-Z]+-\d+\|/);
      expect(hits[0]?.body).not.toContain('zq-hidden');
      expect((await rows(webhookId)).map((row) => row.error).sort()).toEqual([null, 'skipped:private_project'].sort());

      hits.length = 0;
      await database.db.update(webhook).set({ includePrivate: true }).where(eq(webhook.id, webhookId));
      await newIssue(w, w.secret.id, 'zq-chosen');
      await delivery.run();
      expect(textOf()).toContain('zq-chosen');
    });

    it('follows the team’s access too, in issue and comment messages', async () => {
      const w = await world();
      const { id: webhookId } = await hook(w, { format: 'slack', events: ['issue.created', 'comment.created'] });
      const issueId = await newIssue(w, w.open.id, 'zq-team');
      await pushAs(w, w.owner, 'comment.create', { id: uuid7(), issue_id: issueId, body: 'zq-said' });
      await delivery.run();
      expect(hits).toHaveLength(0);
      expect((await rows(webhookId)).map((row) => row.error)).toEqual([
        'skipped:private_project',
        'skipped:private_project',
      ]);

      await database.db.update(webhook).set({ includePrivate: true }).where(eq(webhook.id, webhookId));
      await newIssue(w, w.open.id, 'zq-chosen');
      await delivery.run();
      expect(textOf()).toContain('zq-chosen');
    });

    it('asks where the issue is when it is sent, not when it happened', async () => {
      const w = await world();
      await openTeam(w);
      await hook(w, { format: 'discord' });
      const issueId = await newIssue(w, w.open.id, 'Was open');
      await pushAs(w, w.owner, 'issue.move', { issue_id: issueId, project_id: w.secret.id });
      await delivery.run();
      expect(hits).toHaveLength(0);
    });

    it('sends the test event as a message', async () => {
      const w = await world();
      const { id: webhookId } = await hook(w, { format: 'teams' });
      await app.get(WebhookManual).ping(w.owner, webhookId);
      await delivery.run();
      expect(payloadOf().attachments[0].content.body[0].text).toMatch(/^Test message/);
    });
  });
});
