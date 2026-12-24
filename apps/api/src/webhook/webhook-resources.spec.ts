import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type WebhookEvent, webhookEventSchema } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { cycle, webhook, webhookDelivery, workspaceCounter } from '../database/schema.js';
import { as, push, uuid7 } from '../leak-suite/world.js';
import { changes } from '../sync/change-writer.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createCycle, createProject, createTeam, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { systemResolver } from './ssrf-guard.js';
import { WEBHOOK_SENDER, WebhookDelivery, type WebhookSender } from './webhook-delivery.service.js';
import { createWebhookSecret, deriveWebhookSecretKey, encryptWebhookSecret } from './webhook-secret.js';
import { send } from './webhook-sender.js';
import { verifySignature } from './webhook-signature.js';

// The events of what is around issues (#713), end to end: real mutations, the change log, and a local receiver.

const SIGN_IN_CODE_SECRET = 'test-only-sign-in-code-secret-0123456789';
const KEY = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET });
const APP_URL = 'https://app.thrustq.test';

interface Hit {
  headers: IncomingMessage['headers'];
  body: string;
}

describe.runIf(hasTestDatabase)('webhook events of resources', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let delivery: WebhookDelivery;
  let server: Server;
  let port: number;
  const hits: Hit[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        hits.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      JOBS_RUNNER: 'off',
      PUBLIC_APP_URL: APP_URL,
      SIGN_IN_CODE_SECRET,
    });
    const sender: WebhookSender = (request) =>
      send(request, { resolve: systemResolver, production: false, allowLoopback: true });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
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
    await delivery.idle();
    delivery.changeBatch = 500;
    hits.length = 0;
    await database.db.delete(webhook);
  });

  /** A workspace with an owner, a team, a public project and a private one. */
  async function world() {
    const { id: workspaceId, slug } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(database.db, { workspaceId, access: 'public' });
    const open = await createProject(database.db, { teamId: team.id, name: 'Open' });
    const secret = await createProject(database.db, { teamId: team.id, name: 'Secret', access: 'private' });
    return { workspaceId, slug, owner, team, open, secret };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function hook(w: World, overrides: Partial<typeof webhook.$inferInsert> = {}) {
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
      url: `http://localhost:${port}/hook`,
      events: [...webhookEventSchema.options],
      secretEncrypted: encryptWebhookSecret(KEY, id, secret),
      changeSeq: counter?.lastSeq ?? 0,
      ...overrides,
    });
    return { id, secret };
  }

  const apply = async (w: World, name: string, args: Record<string, unknown>) => {
    const [result] = await push(app, w.owner, w.workspaceId, [{ name, args }]);
    expect(result?.status, JSON.stringify(result)).toBe('applied');
  };
  const create = async (w: World, name: string, args: Record<string, unknown>) => {
    const id = uuid7();
    await apply(w, name, { id, ...args });
    return id;
  };

  /** Runs the job until everything is sent, and gives the payloads that arrived since the last time. */
  async function sent(): Promise<
    { type: WebhookEvent; id: string; actor?: { id: string }; data: Record<string, Record<string, unknown>> }[]
  > {
    await delivery.run();
    await delivery.idle();
    return hits.splice(0).map((hit) => JSON.parse(hit.body));
  }
  const typesOf = (payloads: { type: string }[]) => payloads.map((payload) => payload.type);

  const queued = (webhookId: string) =>
    database.db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.webhookId, webhookId))
      .orderBy(asc(webhookDelivery.eventSeq));

  describe('what happened', () => {
    it('sends a milestone made, edited and deleted, signed, with the row, and only its id once it is gone', async () => {
      const w = await world();
      const { secret } = await hook(w);
      const id = await create(w, 'milestone.create', { project_id: w.open.id, name: 'Beta' });
      await delivery.run();
      await delivery.idle();
      const [hit] = hits.splice(0);
      expect(hit).toBeDefined();
      const header = String(hit?.headers['thrustq-signature']);
      expect(verifySignature(secret, header, hit?.body ?? '', Math.floor(Date.now() / 1000))).toBe(true);
      const payload = JSON.parse(hit?.body ?? 'null');
      expect(hit?.headers['thrustq-event']).toBe('milestone.created');
      expect(payload).toMatchObject({
        type: 'milestone.created',
        workspace_id: w.workspaceId,
        data: { milestone: { id, name: 'Beta', project_id: w.open.id } },
      });
      // A milestone doesn't say who made it.
      expect(payload.actor).toBeUndefined();

      await apply(w, 'milestone.update', { milestone_id: id, name: 'Beta 2' });
      const [updated] = await sent();
      expect(updated).toMatchObject({ type: 'milestone.updated', data: { milestone: { name: 'Beta 2' } } });
      expect(updated?.id).not.toBe(payload.id);

      await apply(w, 'milestone.delete', { milestone_id: id });
      expect(await sent()).toMatchObject([{ type: 'milestone.deleted', data: { milestone: { id } } }]);
    });

    it('follows a document: made, edited, moved, deleted and restored, one event each', async () => {
      const w = await world();
      const { id: webhookId } = await hook(w);
      const id = await create(w, 'document.create', { title: 'Spec', content: 'First' });
      expect(await sent()).toMatchObject([
        { type: 'document.created', actor: { id: w.owner }, data: { document: { id, title: 'Spec' } } },
      ]);

      // Neither a reaction nor an icon is an edit.
      await apply(w, 'document.react', { document_id: id, emoji: '👍', reacted: true });
      await apply(w, 'document.set_appearance', { document_id: id, color: 'red' });
      expect(await sent()).toEqual([]);

      await apply(w, 'document.set_title', { document_id: id, title: 'Plan', base_title: 'Spec' });
      expect(await sent()).toMatchObject([{ type: 'document.updated', data: { document: { title: 'Plan' } } }]);

      await apply(w, 'document.move', { document_id: id, team_id: w.team.id, project_id: null, parent_id: null });
      expect(typesOf(await sent())).toEqual(['document.updated']);

      await apply(w, 'document.delete', { document_id: id });
      expect(await sent()).toMatchObject([{ type: 'document.deleted', data: { document: { id } } }]);
      await apply(w, 'document.restore', { document_id: id });
      expect(typesOf(await sent())).toEqual(['document.updated']);

      // The id of each event is its own.
      const events = await queued(webhookId);
      expect(new Set(events.map((event) => event.eventId)).size).toBe(events.length);
    });

    it('calls a move an update, even when the job reads it in two steps', async () => {
      const w = await world();
      await hook(w);
      const id = await create(w, 'document.create', { title: 'Spec' });
      await sent();
      delivery.changeBatch = 1;
      await apply(w, 'document.move', { document_id: id, team_id: w.team.id, project_id: null, parent_id: null });
      await delivery.run();
      expect(typesOf(await sent())).toEqual(['document.updated']);
    });

    it('sends the comments on a document, and nothing for them when the document goes to the trash', async () => {
      const w = await world();
      const document = await create(w, 'document.create', { title: 'Spec' });
      await hook(w);
      const id = await create(w, 'document_comment.create', { document_id: document, body: 'Looks good' });
      expect(await sent()).toMatchObject([
        {
          type: 'document_comment.created',
          actor: { id: w.owner },
          data: { document_comment: { body: 'Looks good' } },
        },
      ]);
      await apply(w, 'document_comment.edit', { document_comment_id: id, body: 'Looks fine' });
      expect(typesOf(await sent())).toEqual(['document_comment.updated']);
      await apply(w, 'document_comment.set_resolved', { document_comment_id: id, resolved: true });
      expect(typesOf(await sent())).toEqual(['document_comment.updated']);

      await apply(w, 'document.delete', { document_id: document });
      expect(typesOf(await sent())).toEqual(['document.deleted']);
      await apply(w, 'document.restore', { document_id: document });
      expect(typesOf(await sent())).toEqual(['document.updated']);

      await apply(w, 'document_comment.delete', { document_comment_id: id });
      expect(await sent()).toMatchObject([{ type: 'document_comment.deleted', data: { document_comment: { id } } }]);
    });

    it('sends project updates with their comments, initiatives with theirs, and a renamed project', async () => {
      const w = await world();
      await hook(w);
      const update = await create(w, 'project_update.create', {
        project_id: w.open.id,
        health: 'on_track',
        body: 'Fine',
      });
      expect(await sent()).toMatchObject([
        { type: 'project_update.created', actor: { id: w.owner }, data: { project_update: { body: 'Fine' } } },
      ]);
      await apply(w, 'project_update.edit', { project_update_id: update, body: 'Great' });
      await create(w, 'project_update_comment.create', { project_update_id: update, body: 'Nice' });
      expect(typesOf(await sent())).toEqual(['project_update.updated', 'project_update_comment.created']);

      const initiative = await create(w, 'initiative.create', { name: 'Grow' });
      await create(w, 'initiative_update.create', { initiative_id: initiative, health: 'at_risk', body: 'Slow' });
      await apply(w, 'initiative.update', { initiative_id: initiative, name: 'Grow more' });
      expect(typesOf(await sent()).sort()).toEqual([
        'initiative.created',
        'initiative.updated',
        'initiative_update.created',
      ]);

      await apply(w, 'project.rename', { project_id: w.open.id, name: 'Opened' });
      expect(await sent()).toMatchObject([{ type: 'project.updated', data: { project: { name: 'Opened' } } }]);
    });

    it('sends cycles made, changed and deleted', async () => {
      const w = await world();
      await hook(w);
      const made = await database.db.transaction(async (tx) => {
        const row = await createCycle(tx, { teamId: w.team.id, workspaceId: w.workspaceId });
        await changes.upsert(tx, 'cycle', row.id);
        return row;
      });
      expect(await sent()).toMatchObject([{ type: 'cycle.created', data: { cycle: { id: made.id } } }]);
      await apply(w, 'cycle.rename', { cycle_id: made.id, name: 'First' });
      expect(await sent()).toMatchObject([{ type: 'cycle.updated', data: { cycle: { name: 'First' } } }]);
      await database.db.transaction(async (tx) => {
        const removed = await tx.delete(cycle).where(eq(cycle.id, made.id)).returning();
        await changes.delete(tx, 'cycle', removed);
      });
      expect(await sent()).toMatchObject([{ type: 'cycle.deleted', data: { cycle: { id: made.id } } }]);
    });

    it('sends only that an issue was deleted, with its key, and says it is back when it is restored', async () => {
      const w = await world();
      const issueId = await create(w, 'issue.create', { project_id: w.open.id, title: 'Oops' });
      await hook(w, { teamId: w.team.id });
      await apply(w, 'issue.delete', { issue_id: issueId });
      const payloads = await sent();
      expect(payloads).toMatchObject([
        { type: 'issue.deleted', actor: { id: w.owner }, data: { issue: { id: issueId } } },
      ]);
      expect(Object.keys(payloads[0]?.data.issue ?? {}).sort()).toEqual(['id', 'key']);
      await apply(w, 'issue.restore', { issue_id: issueId });
      expect(typesOf(await sent())).toEqual(['issue.updated']);
    });

    it('sends what the webhook asked for, and nothing else', async () => {
      const w = await world();
      await hook(w, { events: ['milestone.deleted'] });
      const id = await create(w, 'milestone.create', { project_id: w.open.id, name: 'Beta' });
      await create(w, 'document.create', { title: 'Spec' });
      await apply(w, 'milestone.delete', { milestone_id: id });
      expect(typesOf(await sent())).toEqual(['milestone.deleted']);
    });
  });

  describe('who may hear it', () => {
    it('skips what went to the trash before it was sent', async () => {
      const w = await world();
      const { id: webhookId } = await hook(w, { events: ['document.created'] });
      const id = await create(w, 'document.create', { title: 'Spec' });
      await apply(w, 'document.delete', { document_id: id });
      expect(await sent()).toEqual([]);
      expect(await queued(webhookId)).toMatchObject([{ error: 'skipped:not_visible' }]);
    });

    it('gives a team webhook the events of its team, and none of the whole workspace or of another team', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId, access: 'public' });
      const elsewhere = await createProject(database.db, { teamId: other.id });
      await hook(w, { teamId: w.team.id });
      await create(w, 'initiative.create', { name: 'Grow' });
      await create(w, 'document.create', { title: 'Everyone' });
      await create(w, 'milestone.create', { project_id: elsewhere.id, name: 'Theirs' });
      await create(w, 'document.create', { title: 'Team', team_id: w.team.id });
      await create(w, 'milestone.create', { project_id: w.open.id, name: 'Ours' });
      const payloads = await sent();
      expect(typesOf(payloads)).toEqual(['document.created', 'milestone.created']);
      expect(payloads[0]?.data.document?.title).toBe('Team');
    });

    it('does not send a team the key a deleted issue got in another team since', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId, access: 'public' });
      const elsewhere = await createProject(database.db, { teamId: other.id });
      const issueId = await create(w, 'issue.create', { project_id: w.open.id, title: 'Oops' });
      const { id: webhookId } = await hook(w, { teamId: w.team.id, events: ['issue.deleted'] });
      await apply(w, 'issue.delete', { issue_id: issueId });
      await apply(w, 'issue.restore', { issue_id: issueId });
      await apply(w, 'issue.move', { issue_id: issueId, project_id: elsewhere.id });
      expect(await sent()).toEqual([]);
      expect(await queued(webhookId)).toMatchObject([{ error: 'skipped:left_team' }]);
    });

    it('does not send a team what has left the team since', async () => {
      const w = await world();
      const other = await createTeam(database.db, { workspaceId: w.workspaceId, access: 'public' });
      const { id: webhookId } = await hook(w, { teamId: w.team.id, events: ['document.created'] });
      const id = await create(w, 'document.create', { title: 'Team', team_id: w.team.id });
      await apply(w, 'document.move', { document_id: id, team_id: other.id, project_id: null, parent_id: null });
      expect(await sent()).toEqual([]);
      expect(await queued(webhookId)).toMatchObject([{ error: 'skipped:left_team' }]);
    });
  });

  describe('chat', () => {
    const text = async () => {
      await delivery.run();
      await delivery.idle();
      return hits.splice(0).map((hit) => JSON.parse(hit.body).text as string);
    };

    it('names and links what the event is about', async () => {
      const w = await world();
      await hook(w, { format: 'slack' });
      const id = await create(w, 'document.create', { title: 'Spec <!channel>' });
      const base = `${APP_URL}/${w.slug}`;
      const [created] = await text();
      expect(created).toContain(`created document <${base}/documents/${id}|Spec &lt;!channel&gt;>`);
      const initiative = await create(w, 'initiative.create', { name: 'Grow' });
      expect((await text())[0]).toContain(`created initiative <${base}/initiative/${initiative}|Grow>`);
      const milestone = await create(w, 'milestone.create', { project_id: w.open.id, name: 'Beta' });
      expect((await text())[0]).toBe(`Milestone <${base}/project/${w.open.prefix}/overview|Beta> was created`);
      await apply(w, 'milestone.delete', { milestone_id: milestone });
      expect((await text())[0]).toBe('A milestone was deleted.');
      await create(w, 'project_update.create', { project_id: w.open.id, health: 'on_track', body: 'All fine' });
      expect((await text())[0]).toContain(
        `posted an update on project <${base}/project/${w.open.prefix}/overview|Open>\n> All fine`,
      );
    });

    it('leaves out a private project unless an owner includes it', async () => {
      const w = await world();
      const { id: webhookId } = await hook(w, { format: 'slack' });
      await create(w, 'milestone.create', { project_id: w.secret.id, name: 'Hidden' });
      const inside = await create(w, 'document.create', { title: 'Hidden', project_id: w.secret.id });
      await create(w, 'document_comment.create', { document_id: inside, body: 'Hidden' });
      expect(await text()).toEqual([]);
      expect((await queued(webhookId)).map((row) => row.error)).toEqual(Array(3).fill('skipped:private_project'));
      await database.db.delete(webhook);

      await hook(w, { format: 'slack', includePrivate: true });
      await create(w, 'milestone.create', { project_id: w.secret.id, name: 'Shown' });
      expect((await text())[0]).toContain('Shown');
    });

    it('leaves out a public project of a private team, which only the team sees', async () => {
      const w = await world();
      const closed = await createTeam(database.db, { workspaceId: w.workspaceId, access: 'private' });
      const inside = await createProject(database.db, { teamId: closed.id });
      const { id: webhookId } = await hook(w, { format: 'slack' });
      await create(w, 'milestone.create', { project_id: inside.id, name: 'Hidden' });
      await create(w, 'project_update.create', { project_id: inside.id, health: 'on_track', body: 'Hidden' });
      const page = await create(w, 'document.create', { title: 'Hidden', project_id: inside.id });
      await create(w, 'document_comment.create', { document_id: page, body: 'Hidden' });
      expect(await text()).toEqual([]);
      expect((await queued(webhookId)).map((row) => row.error)).toEqual(Array(4).fill('skipped:private_project'));
    });

    it('quotes a comment on a document when it is written or edited, not when it is resolved or reacted to', async () => {
      const w = await world();
      const page = await create(w, 'document.create', { title: 'Spec' });
      await hook(w, { format: 'slack', events: ['document_comment.created', 'document_comment.updated'] });
      const id = await create(w, 'document_comment.create', { document_id: page, body: 'First words' });
      expect((await text())[0]).toContain('First words');
      await apply(w, 'document_comment.edit', { document_comment_id: id, body: 'Better words' });
      expect((await text())[0]).toContain('Better words');
      await apply(w, 'document_comment.set_resolved', { document_comment_id: id, resolved: true });
      await apply(w, 'document_comment.react', { document_comment_id: id, emoji: '👍', reacted: true });
      const later = await text();
      expect(later).toHaveLength(2);
      expect(later.join()).not.toContain('words');
    });

    it('says an issue was deleted without repeating its title', async () => {
      const w = await world();
      const issueId = await create(w, 'issue.create', { project_id: w.open.id, title: 'A password' });
      await hook(w, { format: 'slack' });
      await apply(w, 'issue.delete', { issue_id: issueId });
      const [message] = await text();
      expect(message).toMatch(/ deleted <[^|]+\|[A-Z0-9]+-1>$/);
      expect(message).not.toContain('password');
    });
  });

  it('takes the new events over the API', async () => {
    const w = await world();
    const body = { url: `http://localhost:${port}/hook`, events: ['document.created', 'cycle.deleted'] };
    const response = await as(app, w.owner).post('/api/webhooks', body);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.webhook.events).toEqual(['document.created', 'cycle.deleted']);
  });
});
