import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  DEFAULT_GIT_AUTOMATION,
  GITHUB_WEBHOOK_MAX_BYTES,
  gitAutomationSchema,
  githubIntegrationStateSchema,
  githubIntegrationWithSecretSchema,
  type IssueStatus,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activityEvent,
  change,
  githubIntegration,
  gitSettings,
  issue,
  issueGitLink,
  issueSubscription,
  notification,
  project,
  projectMember,
  rateLimitCounter,
  team,
  workspaceMember,
} from '../database/schema.js';
import { as, startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createCycle,
  createIssue,
  createIssueAlias,
  createProject,
  createTeam,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

// #693 through the real endpoints: what a repository webhook may do, and what it does to the issues it names.

interface Connection {
  readonly path: string;
  readonly secret: string;
}

interface PullRequest {
  action?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: 'open' | 'closed';
  draft?: boolean;
  merged?: boolean;
  branch?: string;
  base?: string;
  reviewers?: number;
  author?: string;
  updatedAt?: string;
  review?: { id?: number; state?: string; user: { login: string }; author_association?: string };
  /** The repository the branch is in; a fork's for a pull request from outside. */
  from?: string;
  association?: string;
}

let clock = Date.parse('2026-01-01T00:00:00Z');
const tick = () => {
  clock += 1000;
  return new Date(clock).toISOString();
};

const repository = { full_name: 'acme/app', default_branch: 'main' };

function pullRequest(input: PullRequest = {}) {
  const number = input.number ?? 1;
  return {
    action: input.action ?? 'opened',
    repository,
    ...(input.review ? { review: input.review } : {}),
    pull_request: {
      number,
      title: input.title ?? 'A change',
      body: input.body === undefined ? '' : input.body,
      state: input.state ?? 'open',
      draft: input.draft ?? false,
      merged: input.merged ?? false,
      html_url: `https://github.com/acme/app/pull/${number}`,
      updated_at: input.updatedAt ?? tick(),
      user: { login: input.author ?? 'kim' },
      author_association: input.association ?? 'MEMBER',
      head: { ref: input.branch ?? 'web-1-a-change', repo: { full_name: input.from ?? repository.full_name } },
      base: { ref: input.base ?? 'main' },
      requested_reviewers: Array.from({ length: input.reviewers ?? 0 }, () => ({})),
      requested_teams: [],
    },
  };
}

const sha = (n: number) => n.toString(16).padStart(40, '0');
const push = (branch: string, commits: { n: number; message: string }[]) => ({
  ref: `refs/heads/${branch}`,
  repository,
  commits: commits.map(({ n, message }) => ({
    id: sha(n),
    message,
    url: `https://github.com/acme/app/commit/${sha(n)}`,
    author: { name: 'Kim', username: 'kim' },
  })),
});

const sign = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe.runIf(hasTestDatabase)('github integration', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());

  /** A signed delivery, as GitHub sends it. */
  const deliver = (
    connection: Connection,
    event: string,
    payload: unknown,
    options: { form?: boolean; signature?: string | null; secret?: string; ip?: string } = {},
  ) => {
    const json = JSON.stringify(payload);
    const body = options.form ? new URLSearchParams({ payload: json }).toString() : json;
    const call = http()
      .post(connection.path)
      .set('content-type', options.form ? 'application/x-www-form-urlencoded' : 'application/json')
      .set('x-github-event', event);
    if (options.ip) call.set('x-forwarded-for', options.ip);
    if (options.signature !== null) {
      call.set('x-hub-signature-256', options.signature ?? sign(options.secret ?? connection.secret, body));
    }
    return call.send(body);
  };

  /** Delivers and expects the 200 every accepted delivery gets. */
  const accept = async (connection: Connection, event: string, payload: unknown) => {
    const response = await deliver(connection, event, payload);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  };

  async function connect(userId: string): Promise<Connection> {
    const response = await as(app, userId).post('/api/integrations/github');
    expect(response.status).toBe(201);
    const { integration, secret } = githubIntegrationWithSecretSchema.parse(response.body);
    return { path: new URL(integration.webhookUrl).pathname, secret };
  }

  /** A workspace with an owner, a member, a team and the project WEB with the issue WEB-1. */
  async function setup() {
    const { id: workspaceId, slug } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const member = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const web = await createProject(database.db, { workspaceId, teamId: team.id, prefix: 'WEB' });
    const connection = await connect(owner);
    const make = async (status: IssueStatus = 'todo') =>
      createIssue(database.db, { projectId: web.id, creatorId: owner, status });
    return { workspaceId, slug, owner, member, team, web, connection, make, first: await make() };
  }

  const statusOf = async (id: string) =>
    (await database.db.select({ status: issue.status }).from(issue).where(eq(issue.id, id)))[0]?.status;
  const linksOf = (issueId: string) =>
    database.db.select().from(issueGitLink).where(eq(issueGitLink.issueId, issueId)).orderBy(asc(issueGitLink.id));
  const statusChanges = async (issueId: string) =>
    (
      await database.db
        .select({ data: activityEvent.data, actorId: activityEvent.actorId })
        .from(activityEvent)
        .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'status_changed')))
        .orderBy(asc(activityEvent.id))
    ).map((row) => ({ ...(row.data as object), actorId: row.actorId }));

  describe('settings', () => {
    it('shows the secret once, stores it encrypted, and is the owner’s alone', async () => {
      const { owner, member, connection } = await setup();
      const read = await as(app, owner).get('/api/integrations/github');
      const { integration } = githubIntegrationStateSchema.parse(read.body);
      expect(integration).toMatchObject({ linkCommits: true, lastDeliveryAt: null });
      expect(integration?.webhookUrl).toBe(`https://app.thrustq.test${connection.path}`);
      expect(read.text).not.toContain(connection.secret);
      const [row] = await database.db
        .select()
        .from(githubIntegration)
        .where(eq(githubIntegration.id, integration?.id ?? ''));
      expect(row?.secretEncrypted).not.toContain(connection.secret);

      expect((await as(app, member).get('/api/integrations/github')).status).toBe(403);
      expect((await as(app, member).post('/api/integrations/github')).status).toBe(403);
      expect((await as(app, null).get('/api/integrations/github')).status).toBe(401);
      expect((await as(app, owner).post('/api/integrations/github')).status).toBe(409);
    });

    it('rotates the secret and disconnects, keeping the links', async () => {
      const { owner, connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest());
      const rotated = await as(app, owner).post('/api/integrations/github/rotate-secret');
      expect(rotated.status).toBe(200);
      const { secret } = githubIntegrationWithSecretSchema.parse(rotated.body);
      expect((await deliver(connection, 'ping', {})).status).toBe(401);
      expect((await deliver(connection, 'ping', {}, { secret })).status).toBe(200);

      const removed = await as(app, owner).delete('/api/integrations/github');
      expect(removed.body).toEqual({ integration: null });
      expect((await deliver(connection, 'ping', {}, { secret })).status).toBe(401);
      expect(await linksOf(first.id)).toHaveLength(1);
    });

    it('keeps the branch format, and writes one change when it changes', async () => {
      const { workspaceId, owner, member } = await setup();
      const set = (userId: string, branchFormat: string) => as(app, userId).put('/api/git/settings', { branchFormat });
      expect((await set(owner, 'feature/{key}')).body).toEqual({ branchFormat: 'feature/{key}' });
      expect((await set(owner, 'feature/{key}')).status).toBe(200);
      expect((await set(owner, '{title}')).status).toBe(400);
      expect((await set(member, '{key}')).status).toBe(403);
      const [row] = await database.db.select().from(gitSettings).where(eq(gitSettings.workspaceId, workspaceId));
      expect(row?.branchFormat).toBe('feature/{key}');
      const written = await database.db
        .select()
        .from(change)
        .where(and(eq(change.workspaceId, workspaceId), eq(change.entity, 'git_settings')));
      expect(written).toHaveLength(1);
    });

    it('answers the default automation until an owner changes a team’s', async () => {
      const { owner, member, team } = await setup();
      const path = `/api/teams/${team.id}/git-automation`;
      const read = await as(app, owner).get(path);
      expect(gitAutomationSchema.parse(read.body)).toEqual({ ...DEFAULT_GIT_AUTOMATION, branchRules: [] });
      const rules = { ...DEFAULT_GIT_AUTOMATION, open: 'none', branchRules: [] };
      const saved = await as(app, owner).put(path, rules);
      expect(saved.status).toBe(200);
      expect((await as(app, owner).get(path)).body).toEqual(rules);
      expect((await as(app, member).get(path)).status).toBe(403);
      // Another workspace's team is not there.
      const other = await setup();
      expect((await as(app, other.owner).get(path)).status).toBe(404);
      expect((await as(app, other.owner).put(path, rules)).status).toBe(404);
    });
  });

  describe('the webhook', () => {
    it('refuses a delivery that is unsigned, signed with another secret, or for no integration', async () => {
      const { connection, first } = await setup();
      const other = await setup();
      const unknown = { ...connection, path: '/api/integrations/github/0193f500-0000-7000-8000-000000000000/webhook' };
      const answers = [
        await deliver(connection, 'pull_request', pullRequest(), { signature: null }),
        await deliver(connection, 'pull_request', pullRequest(), { signature: 'sha256=00' }),
        await deliver(connection, 'pull_request', pullRequest(), { secret: other.connection.secret }),
        await deliver(unknown, 'pull_request', pullRequest()),
      ];
      // Alike but for the request's own id: the answer doesn't say which of these it was.
      for (const answer of answers) {
        expect(answer.status).toBe(401);
        expect({ ...answer.body, requestId: '' }).toEqual({ ...answers[0]?.body, requestId: '' });
      }
      expect(await linksOf(first.id)).toHaveLength(0);
    });

    it('stops an address that keeps failing the signature, and never a valid delivery', async () => {
      const { connection } = await setup();
      const bad = () => deliver(connection, 'ping', {}, { signature: 'sha256=00', ip: '203.0.113.9' });
      let last = 0;
      for (let attempt = 0; attempt < 31; attempt++) last = (await bad()).status;
      expect(last).toBe(429);
      expect((await deliver(connection, 'ping', {}, { ip: '203.0.113.9' })).status).toBe(200);
    });

    it('refuses a body over the limit', async () => {
      const { connection } = await setup();
      const response = await deliver(connection, 'ping', { pad: 'x'.repeat(GITHUB_WEBHOOK_MAX_BYTES) });
      expect(response.status).toBe(400);
    });

    it('reads the form content type too, and ignores what it does not know', async () => {
      const { connection, first, owner } = await setup();
      expect((await deliver(connection, 'pull_request', pullRequest(), { form: true })).status).toBe(200);
      expect(await statusOf(first.id)).toBe('in_progress');
      await accept(connection, 'issues', { action: 'opened' });
      await accept(connection, 'pull_request', { action: 'opened', nothing: true });
      await accept(connection, 'push', 'not an object');
      const read = await as(app, owner).get('/api/integrations/github');
      expect(githubIntegrationStateSchema.parse(read.body).integration?.lastDeliveryAt).not.toBeNull();
    });
  });

  describe('pull requests', () => {
    it('follows a pull request from draft to merged', async () => {
      const { workspaceId, owner, connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest({ draft: true }));
      expect(await statusOf(first.id)).toBe('todo');
      expect((await linksOf(first.id))[0]).toMatchObject({
        kind: 'pull_request',
        relation: 'closes',
        repository: 'acme/app',
        number: 1,
        state: 'draft',
        author: 'kim',
        url: 'https://github.com/acme/app/pull/1',
      });
      await accept(connection, 'pull_request', pullRequest({ action: 'ready_for_review' }));
      expect(await statusOf(first.id)).toBe('in_progress');
      await accept(connection, 'pull_request', pullRequest({ action: 'review_requested', reviewers: 1 }));
      expect(await statusOf(first.id)).toBe('in_review');
      await accept(connection, 'pull_request', pullRequest({ action: 'closed', state: 'closed', merged: true }));
      expect(await statusOf(first.id)).toBe('done');
      expect((await linksOf(first.id)).map((link) => link.state)).toEqual(['merged']);
      const statusIds = { from_id: expect.any(String), to_id: expect.any(String) };
      expect(await statusChanges(first.id)).toEqual([
        { from: 'todo', to: 'in_progress', via: 'github', actorId: owner, ...statusIds },
        { from: 'in_progress', to: 'in_review', via: 'github', actorId: owner, ...statusIds },
        { from: 'in_review', to: 'done', via: 'github', actorId: owner, ...statusIds },
      ]);
      const logged = await database.db
        .select({ entity: change.entity })
        .from(change)
        .where(eq(change.workspaceId, workspaceId));
      expect(new Set(logged.map((row) => row.entity))).toEqual(
        new Set(['issue', 'issue_git_link', 'activity_event', 'notification']),
      );
    });

    it('puts a pull request in review for someone else’s review, not the author’s answer', async () => {
      const { connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest());
      const review = (login: string, author_association = 'COLLABORATOR') =>
        pullRequest({ action: 'submitted', review: { user: { login }, author_association } });
      await accept(connection, 'pull_request_review', review('kim'));
      await accept(connection, 'pull_request_review', review('passer-by', 'NONE'));
      expect(await statusOf(first.id)).toBe('in_progress');
      await accept(connection, 'pull_request_review', review('sam'));
      expect(await statusOf(first.id)).toBe('in_review');
    });

    it('leaves a status a person chose until the pull request moves on, and ignores a late delivery', async () => {
      const { connection, first } = await setup();
      const opened = pullRequest();
      await accept(connection, 'pull_request', opened);
      await database.db.update(issue).set({ status: 'backlog' }).where(eq(issue.id, first.id));
      await accept(connection, 'pull_request', pullRequest({ action: 'edited', title: 'Renamed' }));
      expect(await statusOf(first.id)).toBe('backlog');
      expect((await linksOf(first.id))[0]?.title).toBe('Renamed');

      await accept(connection, 'pull_request', pullRequest({ state: 'closed', merged: true }));
      await accept(connection, 'pull_request', opened);
      expect((await linksOf(first.id))[0]?.state).toBe('merged');
      expect(await statusOf(first.id)).toBe('done');
    });

    it('adds an issue it starts to the running cycle of a team with auto-add on', async () => {
      const { team: owning, connection, first } = await setup();
      await database.db.update(team).set({ cyclesEnabled: true, cycleAutoAdd: true }).where(eq(team.id, owning.id));
      const today = new Date().toISOString().slice(0, 10);
      const running = await createCycle(database.db, { teamId: owning.id, startsOn: today, endsOn: today });
      await accept(connection, 'pull_request', pullRequest());
      const [row] = await database.db.select().from(issue).where(eq(issue.id, first.id));
      expect(row).toMatchObject({ status: 'in_progress', cycleId: running.id });
      const [entry] = await database.db
        .select({ data: activityEvent.data })
        .from(activityEvent)
        .where(and(eq(activityEvent.issueId, first.id), eq(activityEvent.kind, 'cycle_changed')));
      expect(entry?.data).toEqual({ from: null, to: running.id, via: 'github' });
    });

    it('finishes an issue only when the last of its pull requests is merged', async () => {
      const { connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest({ number: 1 }));
      await accept(connection, 'pull_request', pullRequest({ number: 2 }));
      await accept(connection, 'pull_request', pullRequest({ number: 1, state: 'closed', merged: true }));
      expect(await statusOf(first.id)).toBe('in_progress');
      await accept(connection, 'pull_request', pullRequest({ number: 2, state: 'closed', merged: true }));
      expect(await statusOf(first.id)).toBe('done');
    });

    it('never finishes an issue for a part of one, a related one or one closed unmerged', async () => {
      const { connection, make, first } = await setup();
      const second = await make();
      const third = await make();
      const body = 'part of WEB-1\nrelated to WEB-2';
      const named = { branch: 'x', body };
      await accept(connection, 'pull_request', pullRequest(named));
      await accept(connection, 'pull_request', pullRequest({ ...named, state: 'closed', merged: true }));
      await accept(connection, 'pull_request', pullRequest({ number: 2, branch: 'web-3' }));
      await accept(connection, 'pull_request', pullRequest({ number: 2, branch: 'web-3', state: 'closed' }));
      expect(await statusOf(first.id)).toBe('in_progress');
      expect(await statusOf(second.id)).toBe('todo');
      expect(await statusOf(third.id)).toBe('in_progress');
      expect((await linksOf(second.id))[0]?.relation).toBe('related');
      expect((await linksOf(third.id))[0]?.state).toBe('closed');
    });

    it('unlinks what an edit no longer names or skips', async () => {
      const { connection, make, first } = await setup();
      const second = await make();
      await accept(connection, 'pull_request', pullRequest({ body: 'fixes WEB-2' }));
      expect(await linksOf(second.id)).toHaveLength(1);
      await accept(connection, 'pull_request', pullRequest({ action: 'edited', body: 'skip WEB-1' }));
      expect(await linksOf(first.id)).toHaveLength(0);
      expect(await linksOf(second.id)).toHaveLength(0);
    });

    it('never moves a canceled issue, and leaves an archived project alone', async () => {
      const { workspaceId, team, connection, make, owner } = await setup();
      const canceled = await make('canceled');
      await accept(connection, 'pull_request', pullRequest({ branch: `web-${canceled.number}` }));
      expect(await statusOf(canceled.id)).toBe('canceled');
      expect(await linksOf(canceled.id)).toHaveLength(1);

      const old = await createProject(database.db, { workspaceId, teamId: team.id, prefix: 'OLD' });
      const archived = await createIssue(database.db, { projectId: old.id, creatorId: owner, status: 'todo' });
      await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, old.id));
      await accept(connection, 'pull_request', pullRequest({ number: 2, branch: 'old-1' }));
      expect(await statusOf(archived.id)).toBe('todo');
      expect(await linksOf(archived.id)).toHaveLength(0);
    });

    it('leaves an issue in the trash alone', async () => {
      const { connection, first } = await setup();
      await database.db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.id, first.id));
      await accept(connection, 'pull_request', pullRequest({ branch: `web-${first.number}` }));
      expect(await statusOf(first.id)).toBe('todo');
      expect(await linksOf(first.id)).toHaveLength(0);
    });

    it('unarchives an issue it moves to an open status', async () => {
      const { connection, make } = await setup();
      const done = await make('done');
      await database.db.update(issue).set({ archivedAt: new Date() }).where(eq(issue.id, done.id));
      await accept(connection, 'pull_request', pullRequest({ branch: `web-${done.number}` }));
      const [row] = await database.db.select().from(issue).where(eq(issue.id, done.id));
      expect(row).toMatchObject({ status: 'in_progress', archivedAt: null });
      const events = await database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, done.id));
      expect(events.map((event) => event.kind)).toEqual(expect.arrayContaining(['status_changed', 'unarchived']));
    });

    it('finds an issue by an ID from before a move', async () => {
      const { workspaceId, team, connection, first } = await setup();
      const old = await createProject(database.db, { workspaceId, teamId: team.id, prefix: 'WAS' });
      await createIssueAlias(database.db, { issueId: first.id, projectId: old.id, number: 7 });
      await accept(connection, 'pull_request', pullRequest({ branch: 'was-7-x' }));
      expect(await linksOf(first.id)).toHaveLength(1);
    });

    it('uses the team’s rule for the branch merged into', async () => {
      const { owner, team, connection, first } = await setup();
      const branchRules = [{ pattern: 'dev', draft: null, open: null, review: null, merged: 'in_review' }];
      const saved = await as(app, owner).put(`/api/teams/${team.id}/git-automation`, {
        ...DEFAULT_GIT_AUTOMATION,
        branchRules,
      });
      expect(saved.status).toBe(200);
      await accept(connection, 'pull_request', pullRequest({ base: 'dev' }));
      await accept(connection, 'pull_request', pullRequest({ base: 'dev', state: 'closed', merged: true }));
      expect(await statusOf(first.id)).toBe('in_review');
    });

    it('takes the address of an issue as its ID', async () => {
      const { slug, connection, first } = await setup();
      const body = `Fixes https://app.thrustq.test/${slug}/issue/WEB-1`;
      await accept(connection, 'pull_request', pullRequest({ branch: 'x', body }));
      expect(await linksOf(first.id)).toHaveLength(1);
    });
  });

  describe('what it tells the Inbox', () => {
    const notices = async (issueId: string) =>
      (
        await database.db
          .select({
            userId: notification.userId,
            actorId: notification.actorId,
            type: notification.type,
            data: notification.data,
          })
          .from(notification)
          .where(eq(notification.issueId, issueId))
          .orderBy(asc(notification.id))
      ).map(({ userId, actorId, type, data }) => ({ userId, actorId, type, result: data.result, number: data.number }));
    const told = (userId: string, result: string) => ({
      userId,
      // Nobody here did it.
      actorId: userId,
      type: 'pull_request',
      result,
      number: 1,
    });
    const review = (state: string, id: number) =>
      pullRequest({
        action: 'submitted',
        review: { id, state, user: { login: 'sam' }, author_association: 'COLLABORATOR' },
      });
    const merged = () => pullRequest({ action: 'closed', state: 'closed', merged: true });

    it('tells the subscribers of changes asked for, an approval and a merge, each once', async () => {
      const { owner, connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest());
      await accept(connection, 'pull_request_review', review('commented', 1));
      expect(await notices(first.id)).toEqual([]);

      await accept(connection, 'pull_request_review', review('changes_requested', 2));
      await accept(connection, 'pull_request_review', review('approved', 3));
      const close = merged();
      await accept(connection, 'pull_request', close);
      await accept(connection, 'pull_request', close);
      expect(await notices(first.id)).toEqual([
        told(owner, 'changes_requested'),
        told(owner, 'approved'),
        told(owner, 'merged'),
      ]);
    });

    it('tells of a close without a merge, and nothing of a pull request that only mentions the issue', async () => {
      const { owner, connection, first, make } = await setup();
      const mentioned = await make();
      const named = { branch: 'work', body: `Fixes WEB-1. Related to WEB-${mentioned.number}` };
      await accept(connection, 'pull_request', pullRequest(named));
      await accept(connection, 'pull_request', pullRequest({ ...named, action: 'closed', state: 'closed' }));
      expect(await notices(first.id)).toEqual([told(owner, 'closed')]);
      expect(await notices(mentioned.id)).toEqual([]);
    });

    it('takes no word of a review from someone outside a public repository', async () => {
      const { connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest());
      await accept(
        connection,
        'pull_request_review',
        pullRequest({
          action: 'submitted',
          review: { id: 9, state: 'approved', user: { login: 'stranger' }, author_association: 'NONE' },
        }),
      );
      expect(await notices(first.id)).toEqual([]);
    });

    it('tells nobody who cannot see a private project, subscribed by hand or not', async () => {
      const { owner, member, connection, first, web } = await setup();
      await database.db.insert(issueSubscription).values({ userId: member, issueId: first.id, subscribed: true });
      await database.db.update(project).set({ access: 'private' }).where(eq(project.id, web.id));
      await database.db.insert(projectMember).values({ projectId: web.id, userId: owner });
      await accept(connection, 'pull_request', pullRequest());
      await accept(connection, 'pull_request', merged());
      expect(await notices(first.id)).toEqual([told(owner, 'merged')]);
    });
  });

  describe('what someone outside the repository does', () => {
    const fork = { from: 'stranger/app', association: 'NONE', author: 'stranger' };

    it('counts only once it is merged, and as it read then', async () => {
      const { connection, make, first } = await setup();
      const done = await make('done');
      const body = `fixes WEB-${done.number}`;
      await accept(connection, 'pull_request', pullRequest({ ...fork, body }));
      await accept(
        connection,
        'pull_request',
        pullRequest({ ...fork, body, action: 'review_requested', reviewers: 1 }),
      );
      expect(await statusOf(first.id)).toBe('todo');
      expect(await statusOf(done.id)).toBe('done');
      expect(await linksOf(first.id)).toHaveLength(0);

      await accept(
        connection,
        'pull_request',
        pullRequest({ ...fork, action: 'closed', state: 'closed', merged: true }),
      );
      expect(await statusOf(first.id)).toBe('done');

      // Edited by its author after the merge: nothing of it is read again.
      const other = await make();
      const edited = { ...fork, action: 'edited', state: 'closed' as const, merged: true };
      await accept(connection, 'pull_request', pullRequest({ ...edited, body: `fixes WEB-${other.number}` }));
      expect(await linksOf(other.id)).toHaveLength(0);
      expect(await statusOf(other.id)).toBe('todo');
    });

    it('is not asked of a fork of someone of the repository, or of a private one', async () => {
      const { connection, first, make } = await setup();
      await accept(connection, 'pull_request', pullRequest({ from: 'kim/app' }));
      expect(await statusOf(first.id)).toBe('in_progress');

      const second = await make();
      const event = pullRequest({ ...fork, number: 2, branch: `web-${second.number}` });
      await accept(connection, 'pull_request', { ...event, repository: { ...repository, private: true } });
      expect(await statusOf(second.id)).toBe('in_progress');
    });
  });

  it('refuses a signed delivery once the owner who made the secret is one no longer, until it is rotated', async () => {
    const { workspaceId, owner, connection, first } = await setup();
    const next = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    await database.db
      .update(workspaceMember)
      .set({ role: 'member' })
      .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, owner)));

    expect((await deliver(connection, 'pull_request', pullRequest())).status).toBe(403);
    expect(await linksOf(first.id)).toHaveLength(0);
    expect(await statusOf(first.id)).toBe('todo');
    const read = await as(app, next).get('/api/integrations/github');
    expect(githubIntegrationStateSchema.parse(read.body).integration?.paused).toBe(true);

    const rotated = await as(app, next).post('/api/integrations/github/rotate-secret');
    const { integration, secret } = githubIntegrationWithSecretSchema.parse(rotated.body);
    expect(integration.paused).toBe(false);
    expect((await deliver(connection, 'pull_request', pullRequest(), { secret })).status).toBe(200);
    expect(await statusOf(first.id)).toBe('in_progress');
  });

  it('keeps a pull request merged when a delivery of the same second says otherwise', async () => {
    const { connection, first } = await setup();
    const updatedAt = tick();
    await accept(connection, 'pull_request', pullRequest({ state: 'closed', merged: true, updatedAt }));
    const review = { user: { login: 'sam' }, author_association: 'MEMBER' };
    await accept(connection, 'pull_request_review', pullRequest({ action: 'submitted', review, updatedAt }));
    expect((await linksOf(first.id))[0]?.state).toBe('merged');
    expect(await statusOf(first.id)).toBe('done');
  });

  it('takes the branch rule of the pull request that finishes the issue, not of the one that changed', async () => {
    const { owner, team, connection, first } = await setup();
    const branchRules = [{ pattern: 'dev', draft: null, open: null, review: null, merged: 'in_review' }];
    await as(app, owner).put(`/api/teams/${team.id}/git-automation`, { ...DEFAULT_GIT_AUTOMATION, branchRules });
    await accept(connection, 'pull_request', pullRequest({ number: 1, base: 'main' }));
    await accept(connection, 'pull_request', pullRequest({ number: 2, base: 'dev' }));
    await accept(connection, 'pull_request', pullRequest({ number: 1, base: 'main', state: 'closed', merged: true }));
    await accept(connection, 'pull_request', pullRequest({ number: 2, base: 'dev', state: 'closed' }));
    expect(await statusOf(first.id)).toBe('done');
  });

  describe('commits', () => {
    it('starts an issue from a branch and finishes it on the default branch', async () => {
      const { connection, first, make } = await setup();
      const second = await make();
      const commits = [
        { n: 1, message: 'Fixes WEB-1: the thing\n\nmore' },
        { n: 2, message: 'WEB-2 is only mentioned' },
      ];
      await accept(connection, 'push', push('kim/work', commits));
      expect(await statusOf(first.id)).toBe('in_progress');
      expect(await linksOf(first.id)).toMatchObject([
        { kind: 'commit', sha: sha(1), state: 'pushed', branch: 'kim/work', title: 'Fixes WEB-1: the thing' },
      ]);
      expect(await linksOf(second.id)).toHaveLength(0);

      await accept(connection, 'push', push('main', commits));
      expect(await statusOf(first.id)).toBe('done');
      expect(await linksOf(first.id)).toMatchObject([{ state: 'merged', branch: 'main' }]);
      // Pushed again to another branch: it stays where it got.
      await accept(connection, 'push', push('other', commits));
      expect(await linksOf(first.id)).toMatchObject([{ state: 'merged', branch: 'main' }]);
    });

    it('leaves the status to the pull requests while one is open', async () => {
      const { connection, first } = await setup();
      await accept(connection, 'pull_request', pullRequest());
      await accept(connection, 'push', push('main', [{ n: 1, message: 'fixes WEB-1' }]));
      expect(await statusOf(first.id)).toBe('in_progress');
    });

    it('reads no commits once the workspace turns them off', async () => {
      const { owner, connection, first } = await setup();
      const off = await as(app, owner).patch('/api/integrations/github', { linkCommits: false });
      expect(off.body).toMatchObject({ linkCommits: false });
      await accept(connection, 'push', push('main', [{ n: 1, message: 'fixes WEB-1' }]));
      expect(await linksOf(first.id)).toHaveLength(0);
      expect(await statusOf(first.id)).toBe('todo');
    });
  });

  it('changes nothing in another workspace, whatever a delivery names', async () => {
    // Both have WEB-1.
    const mine = await setup();
    const theirs = await setup();
    const body = `fixes WEB-1 and https://app.thrustq.test/${mine.slug}/issue/WEB-1`;
    await accept(theirs.connection, 'pull_request', pullRequest({ body, state: 'closed', merged: true }));
    await accept(theirs.connection, 'push', push('main', [{ n: 9, message: body }]));
    expect(await statusOf(theirs.first.id)).toBe('done');
    expect(await statusOf(mine.first.id)).toBe('todo');
    expect(await linksOf(mine.first.id)).toHaveLength(0);
    expect(await statusChanges(mine.first.id)).toEqual([]);
  });

  describe('GitLab', () => {
    const project = {
      path_with_namespace: 'group/sub/app',
      web_url: 'https://gitlab.com/group/sub/app',
      default_branch: 'main',
      visibility_level: 20,
    };

    async function gitlab(userId: string) {
      const rotated = await as(app, userId).post('/api/integrations/github/rotate-secret');
      const { integration, secret, gitlabToken } = githubIntegrationWithSecretSchema.parse(rotated.body);
      return { path: new URL(integration.gitlabWebhookUrl).pathname, token: gitlabToken, secret };
    }

    const send = (connection: { path: string; token: string }, event: string, payload: unknown) =>
      http()
        .post(connection.path)
        .set('content-type', 'application/json')
        .set('x-gitlab-event', event)
        .set('x-gitlab-token', connection.token)
        .send(JSON.stringify(payload));

    const mergeRequest = (attributes: Record<string, unknown> = {}, userId = 1) => ({
      object_kind: 'merge_request',
      user: { id: userId, username: userId === 1 ? 'kim' : 'sam' },
      project,
      object_attributes: {
        iid: 7,
        title: 'A change',
        description: '',
        state: 'opened',
        action: 'open',
        draft: false,
        source_branch: 'web-1-a-change',
        target_branch: 'main',
        source_project_id: 10,
        target_project_id: 10,
        author_id: 1,
        url: 'https://gitlab.com/group/sub/app/-/merge_requests/7',
        updated_at: tick()
          .replace('T', ' ')
          .replace(/\.\d+Z$/, ' UTC'),
        ...attributes,
      },
      reviewers: [],
    });

    it('follows a merge request from opened to approved to merged, keeping its author', async () => {
      const { owner, first } = await setup();
      const connection = await gitlab(owner);
      expect((await send(connection, 'Merge Request Hook', mergeRequest())).body).toEqual({ status: 'ok' });
      expect(await statusOf(first.id)).toBe('in_progress');
      expect(await linksOf(first.id)).toMatchObject([
        { kind: 'pull_request', number: 7, repository: 'gitlab.com/group/sub/app', state: 'open', author: 'kim' },
      ]);

      await send(connection, 'Merge Request Hook', mergeRequest({ action: 'approved' }, 2));
      expect(await statusOf(first.id)).toBe('in_review');
      expect(await linksOf(first.id)).toMatchObject([{ state: 'in_review', author: 'kim' }]);

      await send(connection, 'Merge Request Hook', mergeRequest({ action: 'merge', state: 'merged' }, 2));
      expect(await statusOf(first.id)).toBe('done');
      expect(await linksOf(first.id)).toMatchObject([{ state: 'merged', author: 'kim' }]);
      expect(await statusChanges(first.id)).toMatchObject([{ via: 'gitlab' }, { via: 'gitlab' }, { via: 'gitlab' }]);
    });

    it('takes no repository without a namespace, which could read as a GitHub one', async () => {
      const { owner, first } = await setup();
      const connection = await gitlab(owner);
      const forged = { ...project, web_url: 'https://acme', path_with_namespace: 'app' };
      await send(connection, 'Merge Request Hook', { ...mergeRequest(), project: forged });
      expect(await linksOf(first.id)).toHaveLength(0);
    });

    it('closes a merge request whose source fork is gone', async () => {
      const { owner, first } = await setup();
      const connection = await gitlab(owner);
      const own = { ...project, visibility_level: 0 };
      await send(connection, 'Merge Request Hook', { ...mergeRequest({ source_project_id: 99 }), project: own });
      const gone = mergeRequest({ source_project_id: null, action: 'close', state: 'closed' });
      await send(connection, 'Merge Request Hook', { ...gone, project: own });
      expect(await linksOf(first.id)).toMatchObject([{ state: 'closed' }]);
    });

    it('takes nothing from a fork of a public project until it is merged', async () => {
      const { owner, first } = await setup();
      const connection = await gitlab(owner);
      const fork = { source_project_id: 99 };
      await send(connection, 'Merge Request Hook', mergeRequest(fork, 2));
      expect(await linksOf(first.id)).toHaveLength(0);
      expect(await statusOf(first.id)).toBe('todo');
      await send(connection, 'Merge Request Hook', mergeRequest({ ...fork, action: 'merge', state: 'merged' }, 3));
      expect(await statusOf(first.id)).toBe('done');
    });

    it('links the commits of a push', async () => {
      const { owner, first } = await setup();
      const connection = await gitlab(owner);
      const url = `https://gitlab.com/group/sub/app/-/commit/${sha(5)}`;
      await send(connection, 'Push Hook', {
        ref: 'refs/heads/main',
        after: sha(5),
        project,
        commits: [{ id: sha(5), message: 'fixes WEB-1', url, author: { name: 'Kim', email: 'kim@example.com' } }],
      });
      expect(await statusOf(first.id)).toBe('done');
      expect(await linksOf(first.id)).toMatchObject([{ kind: 'commit', state: 'merged', author: 'Kim' }]);
    });

    it('refuses a wrong token, the GitHub secret, and a token from before a rotation', async () => {
      const { owner, first } = await setup();
      const old = await gitlab(owner);
      const connection = await gitlab(owner);
      // The test of the limit on bad deliveries used it up for the address every test sends from.
      await database.db.delete(rateLimitCounter);
      for (const token of ['', 'nonsense', connection.secret, old.token]) {
        const response = await send({ path: connection.path, token }, 'Merge Request Hook', mergeRequest());
        expect(response.status, token).toBe(401);
      }
      expect(await linksOf(first.id)).toHaveLength(0);
    });
  });
});
