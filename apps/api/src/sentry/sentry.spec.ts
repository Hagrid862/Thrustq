import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sentryIntegrationStateSchema } from '@thrustq/shared/sentry';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  issue,
  project,
  rateLimitCounter,
  sentryIntegration,
  sentryIssueLink,
  workspaceMember,
} from '../database/schema.js';
import { as, startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createProject, createTeam, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { readSentry } from './sentry-payload.js';

// #707 through the real endpoints: what a Sentry alert may make, and who may set it up.

const SECRET = 'sentry-client-secret-zq-0123456789';

const alert = (issueId: string, title = 'TypeError: x is undefined') => ({
  action: 'triggered',
  data: {
    event: {
      issue_id: issueId,
      title,
      level: 'error',
      culprit: 'app/checkout in pay',
      web_url: `https://acme.sentry.io/issues/${issueId}/events/abc/`,
    },
    triggered_rule: 'New errors',
  },
});

describe('readSentry', () => {
  it('keeps what an error says inside a code block, and takes only web addresses', () => {
    const found = readSentry('event_alert', {
      action: 'triggered',
      data: {
        event: {
          issue_id: 5,
          title: '  Bad\nthing\u0000 ',
          culprit: '``` [@all](mention:x)',
          web_url: 'javascript:alert(1)',
        },
      },
    });
    expect(found).toEqual({
      externalId: '5',
      title: 'Bad thing',
      description: "Created from Sentry.\n\n```\nWhere: ''' [@all](mention:x)\n```",
    });
  });

  it('reads a new issue, and nothing else', () => {
    const data = { issue: { id: '9', title: 'Boom', permalink: 'https://sentry.io/i/9' } };
    expect(readSentry('issue', { action: 'created', data })?.description).toBe(
      'Created from Sentry: <https://sentry.io/i/9>',
    );
    expect(readSentry('issue', { action: 'resolved', data })).toBeNull();
    expect(readSentry('metric_alert', alert('1'))).toBeNull();
  });
});

describe.runIf(hasTestDatabase)('sentry integration', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());
  // Every test sends from one address.
  beforeEach(() => database.db.delete(rateLimitCounter));

  async function setup() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const member = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const web = await createProject(database.db, { teamId: team.id });
    const save = (body: object, userId = owner) => as(app, userId).put('/api/integrations/sentry', body);
    return { workspaceId, owner, member, web, save };
  }

  async function connect() {
    const w = await setup();
    const saved = await w.save({ projectId: w.web.id, clientSecret: SECRET });
    expect(saved.status, saved.text).toBe(200);
    const { integration } = sentryIntegrationStateSchema.parse(saved.body);
    return { ...w, path: new URL(integration?.webhookUrl ?? '').pathname };
  }

  const deliver = (path: string, payload: unknown, options: { secret?: string; resource?: string } = {}) => {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(path)
      .set('content-type', 'application/json')
      .set('sentry-hook-resource', options.resource ?? 'event_alert')
      .set(
        'sentry-hook-signature',
        createHmac('sha256', options.secret ?? SECRET)
          .update(body)
          .digest('hex'),
      )
      .send(body);
  };
  const issuesOf = (projectId: string) => database.db.select().from(issue).where(eq(issue.projectId, projectId));

  it('makes one issue for one Sentry issue, however often it alerts', async () => {
    const w = await connect();
    const [first, second] = await Promise.all([deliver(w.path, alert('100')), deliver(w.path, alert('100'))]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.body).toEqual({ status: 'ok' });
    await deliver(w.path, alert('100'));
    await deliver(w.path, alert('101', 'Another'));
    const made = await issuesOf(w.web.id);
    expect(made.map((row) => row.title).sort()).toEqual(['Another', 'TypeError: x is undefined']);
    expect(made[0]).toMatchObject({ creatorId: w.owner, status: 'backlog' });
    expect(made[0]?.description).toContain('Created from Sentry: <https://acme.sentry.io/issues/');
    expect(await database.db.select().from(sentryIssueLink)).toHaveLength(2);
  });

  it('is the owners’ alone, stores the secret encrypted and never answers it', async () => {
    const w = await connect();
    const read = await as(app, w.owner).get('/api/integrations/sentry');
    expect(read.text).not.toContain(SECRET);
    expect(sentryIntegrationStateSchema.parse(read.body).integration).toMatchObject({
      hasSecret: true,
      projectId: w.web.id,
      paused: false,
    });
    const [row] = await database.db
      .select()
      .from(sentryIntegration)
      .where(eq(sentryIntegration.workspaceId, w.workspaceId));
    expect(row?.secretEncrypted?.toString('latin1')).not.toContain(SECRET);
    expect((await as(app, w.member).get('/api/integrations/sentry')).status).toBe(403);
    expect((await w.save({ projectId: w.web.id }, w.member)).status).toBe(403);
    // Another workspace's project is not there.
    const other = await setup();
    expect((await w.save({ projectId: other.web.id })).status).toBe(404);
  });

  it('refuses a delivery without a secret, with a wrong signature, or for no integration', async () => {
    const w = await setup();
    const saved = await w.save({ projectId: w.web.id });
    const { integration } = sentryIntegrationStateSchema.parse(saved.body);
    expect(integration?.hasSecret).toBe(false);
    const path = new URL(integration?.webhookUrl ?? '').pathname;
    expect((await deliver(path, alert('1'), { secret: 'no secret' })).status).toBe(401);
    await w.save({ projectId: w.web.id, clientSecret: SECRET });
    expect((await deliver(path, alert('1'), { secret: 'another-secret' })).status).toBe(401);
    const unknown = '/api/integrations/sentry/0193f500-0000-7000-8000-000000000009/webhook';
    expect((await deliver(unknown, alert('1'))).status).toBe(401);
    expect(await issuesOf(w.web.id)).toHaveLength(0);
  });

  it('makes nothing in an archived project', async () => {
    const w = await connect();
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, w.web.id));
    expect((await deliver(w.path, alert('1'))).status).toBe(200);
    expect(await issuesOf(w.web.id)).toHaveLength(0);
    expect((await w.save({ projectId: w.web.id })).status).toBe(409);
  });

  it('pauses once the owner who entered the secret is one no longer, and disconnects', async () => {
    const w = await connect();
    const next = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
    await database.db
      .update(workspaceMember)
      .set({ role: 'member' })
      .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
    expect((await deliver(w.path, alert('1'))).status).toBe(403);
    expect(await issuesOf(w.web.id)).toHaveLength(0);
    expect((await w.save({ projectId: w.web.id, clientSecret: SECRET }, next)).status).toBe(200);
    expect((await deliver(w.path, alert('1'))).status).toBe(200);

    expect((await as(app, next).delete('/api/integrations/sentry')).body).toEqual({ integration: null });
    expect((await deliver(w.path, alert('2'))).status).toBe(401);
    expect(await issuesOf(w.web.id)).toHaveLength(1);
  });

  it('stops after 60 deliveries in a minute', async () => {
    const w = await connect();
    let last = 0;
    for (let count = 0; count < 61; count++) last = (await deliver(w.path, {}, { resource: 'installation' })).status;
    expect(last).toBe(429);
  });
});
