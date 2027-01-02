import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Comment } from '@thrustq/shared';
import {
  githubAccountSchema,
  githubAppSchema,
  githubAppStateSchema,
  githubAuthorizeSchema,
  githubInstallationsSchema,
  githubManifestSchema,
  githubSyncSchema,
} from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, type Config, loadConfig } from '../config/config.js';
import {
  activityEvent,
  change,
  comment,
  githubApp,
  githubState,
  githubSync,
  githubSyncedComment,
  githubSyncedIssue,
  issue,
  issueGithub,
  issueGitLink,
  issueImportLink,
  issueLabel,
  issueRelation,
  label,
  notification,
  project,
  team,
  workspaceMember,
} from '../database/schema.js';
import { TrashPurger } from '../issue-api/trash-purger.service.js';
import { Jobs } from '../jobs/jobs.js';
import { as, push, uuid7 } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createIssueSubscription,
  createLabel,
  createProject,
  createTeam,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { APP_ID, FakeGithub, type FakeRepository, type FakeUser } from '../test/github-fake.js';
import { GithubSyncJob } from './github-sync.job.js';

// The GitHub App through the real endpoints and the real job, against a GitHub in memory (`test/github-fake.ts`).

const APP_URL = 'https://app.thrustq.test';

describe.runIf(hasTestDatabase)('GitHub App', () => {
  const database = setupTestDatabase();
  const github = new FakeGithub();
  let app: INestApplication;
  const db = () => database.db;
  let config: Config;
  const environment = () => ({
    NODE_ENV: 'test',
    DATABASE_URL: database.url,
    PUBLIC_APP_URL: APP_URL,
    SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
    GITHUB_APP: 'on',
    GITHUB_API_URL: github.url,
    GITHUB_WEB_URL: github.url,
  });

  async function startApp(used: Config) {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(used)
      .compile();
    const started = configureApp(module.createNestApplication({ logger: false }));
    await started.init();
    return started;
  }

  beforeAll(async () => {
    await github.start();
    config = loadConfig(environment());
    app = await startApp(config);
  });

  afterAll(async () => {
    await app?.close();
    await github.stop();
  });

  const run = () => app.get(GithubSyncJob).run();

  async function workspaceWithOwner() {
    const workspace = await createWorkspace(db());
    const owner = await createWorkspaceMember(db(), { workspaceId: workspace.id, role: 'owner' });
    const member = await createWorkspaceMember(db(), { workspaceId: workspace.id });
    const openTeam = await createTeam(db(), { workspaceId: workspace.id, access: 'public' });
    const openProject = await createProject(db(), { workspaceId: workspace.id, teamId: openTeam.id });
    return { workspace, owner: owner.userId, member: member.userId, team: openTeam, project: openProject };
  }
  type Setting = Awaited<ReturnType<typeof workspaceWithOwner>>;

  const at = (s: Setting, path: string) => `${path}?workspace_id=${s.workspace.id}`;

  async function register(s: Setting) {
    const manifest = await as(app, s.owner).post(at(s, '/api/integrations/github-app/manifest'), {});
    expect(manifest.status, JSON.stringify(manifest.body)).toBe(200);
    const { action } = githubManifestSchema.parse(manifest.body);
    const state = new URL(action).searchParams.get('state') as string;
    const made = await as(app, s.owner).post(at(s, '/api/integrations/github-app/conversion'), { code: 'abc', state });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return githubAppSchema.parse(made.body);
  }

  async function sync(
    s: Setting,
    repository: FakeRepository,
    values: { direction?: 'import' | 'two_way'; projectId?: string; publicConfirmed?: boolean } = {},
  ) {
    return as(app, s.owner).post(at(s, '/api/integrations/github-app/syncs'), {
      installationId: repository.installationId,
      repositoryId: repository.id,
      projectId: values.projectId ?? s.project.id,
      direction: values.direction ?? 'two_way',
      ...(values.publicConfirmed !== undefined && { publicConfirmed: values.publicConfirmed }),
    });
  }

  let repositories = 0;
  /** A workspace with an app and one synced private repository of its own. */
  async function synced(options: { direction?: 'import' | 'two_way'; private?: boolean } = {}) {
    const s = await workspaceWithOwner();
    await register(s);
    const repository = github.repository(`acme/repo-${++repositories}`, {
      private: options.private ?? true,
      installationId: 100 + repositories,
    });
    const made = await sync(s, repository, {
      ...(options.direction && { direction: options.direction }),
      publicConfirmed: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return { ...s, repository, sync: githubSyncSchema.parse(made.body) };
  }
  type Synced = Awaited<ReturnType<typeof synced>>;

  function deliver(workspaceId: string, event: string, payload: object, secret = github.webhookSecret) {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(`/api/integrations/github-app/${workspaceId}/webhook`)
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', randomUUID())
      .set('x-hub-signature-256', `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
      .send(body);
  }

  const repositoryOf = (r: FakeRepository) => ({
    id: r.id,
    full_name: r.fullName,
    private: r.private,
    default_branch: 'main',
  });

  /** The `issues` delivery about an issue of the fake, then a run of the job. */
  async function told(s: Synced, number: number) {
    const found = s.repository.issues.get(number);
    const answer = await deliver(s.workspace.id, 'issues', {
      action: 'edited',
      issue: { number, created_at: found?.created_at },
      repository: repositoryOf(s.repository),
      installation: { id: s.repository.installationId },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    await run();
  }

  const issuesOf = (projectId: string) =>
    db().select().from(issue).where(eq(issue.projectId, projectId)).orderBy(asc(issue.number));
  const issueById = async (id: string) => {
    const [row] = await db().select().from(issue).where(eq(issue.id, id));
    if (!row) throw new Error('no issue');
    return row;
  };
  const commentsOf = (issueId: string) =>
    db().select().from(comment).where(eq(comment.issueId, issueId)).orderBy(asc(comment.createdAt), asc(comment.id));

  async function mutate(userId: string, s: Setting, name: string, args: Record<string, unknown>) {
    const [result] = await push(app, userId, s.workspace.id, [{ name, args }]);
    expect(result?.status, JSON.stringify(result)).toBe('applied');
  }

  /** A new issue made in Thrustq, published by the job; its GitHub issue. */
  async function published(s: Synced, values: Record<string, unknown> = {}) {
    const id = uuid7();
    await mutate(s.owner, s, 'issue.create', { id, project_id: s.project.id, title: 'From Thrustq', ...values });
    await run();
    const [link] = await db().select().from(issueGithub).where(eq(issueGithub.issueId, id));
    if (!link) throw new Error('not published');
    const onGithub = s.repository.issues.get(link.number);
    if (!onGithub) throw new Error('not on GitHub');
    return { id, onGithub };
  }

  async function connect(s: Setting, userId: string, account: FakeUser) {
    const started = await as(app, userId).post(at(s, '/api/me/github-account/authorize'), {});
    const state = new URL(githubAuthorizeSchema.parse(started.body).url).searchParams.get('state') as string;
    const code = `code-${account.id}`;
    github.oauthCodes.set(code, account);
    return as(app, userId).post(at(s, '/api/me/github-account'), { code, state });
  }

  describe('registering the app', () => {
    it('is for owners, keeps the keys and takes a state only once', async () => {
      const s = await workspaceWithOwner();
      const path = at(s, '/api/integrations/github-app/manifest');
      expect((await as(app, s.member).post(path, {})).status).toBe(403);
      expect((await as(app, null).post(path, {})).status).toBe(401);
      const stranger = await workspaceWithOwner();
      expect((await as(app, stranger.owner).post(path, {})).status).toBe(404);

      const answer = githubManifestSchema.parse((await as(app, s.owner).post(path, {})).body);
      const manifest = JSON.parse(answer.manifest);
      expect(manifest).toMatchObject({
        public: false,
        hook_attributes: { url: `${APP_URL}/api/integrations/github-app/${s.workspace.id}/webhook` },
      });
      expect(manifest.default_permissions).not.toHaveProperty('administration');
      // GitHub only sends a sign-in back to an address registered exactly (checked against account authorize).
      expect(manifest.callback_urls).toEqual([`${APP_URL}/${s.workspace.slug}/settings/profile`]);
      const state = new URL(answer.action).searchParams.get('state') as string;
      const conversion = at(s, '/api/integrations/github-app/conversion');
      const forged = await as(app, s.owner).post(conversion, { code: 'abc', state: 'x'.repeat(43) });
      expect(forged.status).toBe(400);
      const made = await as(app, s.owner).post(conversion, { code: 'abc', state });
      expect(made.status).toBe(201);
      expect((await as(app, s.owner).post(conversion, { code: 'abc', state })).status).toBe(400);

      const state2 = githubAppStateSchema.parse(
        (await as(app, s.owner).get(at(s, '/api/integrations/github-app'))).body,
      );
      for (const text of [JSON.stringify(made.body), JSON.stringify(state2)]) {
        expect(text).not.toContain('PRIVATE KEY');
        expect(text).not.toContain('fake-client-secret');
        expect(text).not.toContain(github.webhookSecret);
      }
      const [row] = await db().select().from(githubApp).where(eq(githubApp.workspaceId, s.workspace.id));
      expect(row?.privateKeyEncrypted.toString('latin1')).not.toContain('PRIVATE KEY');
      expect(row?.webhookSecretEncrypted.toString('latin1')).not.toContain(github.webhookSecret);
    });

    it('lists where the app is installed', async () => {
      const s = await workspaceWithOwner();
      await register(s);
      github.repository('acme/listed', { installationId: 55 });
      const answer = await as(app, s.owner).get(at(s, '/api/integrations/github-app/installations'));
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      const { installations } = githubInstallationsSchema.parse(answer.body);
      expect(installations.find((i) => i.id === 55)?.repositories.map((r) => r.name)).toEqual(['acme/listed']);
      expect((await as(app, s.member).get(at(s, '/api/integrations/github-app/installations'))).status).toBe(403);
    });

    it('refuses syncs that would show private work, or a public repository unconfirmed', async () => {
      const s = await workspaceWithOwner();
      await register(s);
      const hidden = await createProject(db(), {
        workspaceId: s.workspace.id,
        teamId: s.team.id,
        access: 'private',
      });
      const open = github.repository('acme/open', { private: false, installationId: 56 });
      const closed = github.repository('acme/closed', { installationId: 56 });
      // The owner sees the private project only as its member.
      await db().execute(sql`insert into project_member (project_id, user_id) values (${hidden.id}, ${s.owner})`);

      expect((await sync(s, closed, { projectId: hidden.id })).status).toBe(409);
      expect((await sync(s, closed, { projectId: hidden.id, direction: 'import' })).status).toBe(201);
      expect((await sync(s, open)).status).toBe(409);
      expect((await sync(s, open, { publicConfirmed: true })).status).toBe(201);
      expect((await sync(s, open, { publicConfirmed: true })).status).toBe(409);
      const unknown = { ...closed, id: 1 };
      expect((await sync(s, unknown)).status).toBe(404);
    });
  });

  describe('the webhook', () => {
    it('takes only deliveries signed with the app’s secret', async () => {
      const s = await workspaceWithOwner();
      await register(s);
      expect((await deliver(s.workspace.id, 'ping', {}, 'wrong')).status).toBe(401);
      expect((await deliver(randomUUID(), 'ping', {})).status).toBe(401);
      expect((await deliver(s.workspace.id, 'ping', {})).status).toBe(200);
    });
  });

  describe('issue sync', () => {
    it('brings a new GitHub issue over once, without mentions or references', async () => {
      const s = await synced();
      const bug = await createLabel(db(), { workspaceId: s.workspace.id, name: 'Bug' });
      const other = await createIssue(db(), { projectId: s.project.id });
      const author = github.user('outsider');
      const onGithub = github.issue(s.repository, {
        user: author,
        title: 'Crash on save',
        body: `It crashes.\r\nSee ${s.project.prefix}-${other.number} @someone <!-- thrustq:issue:${randomUUID()} -->`,
        labels: [{ name: 'bug' }, { name: 'unknown-here' }],
        state: 'closed',
        state_reason: 'not_planned',
      });
      await told(s, onGithub.number);
      await told(s, onGithub.number);

      const rows = (await issuesOf(s.project.id)).filter((row) => row.id !== other.id);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({ title: 'Crash on save', status: 'canceled', creatorId: s.owner });
      expect(row?.description).toBe(`It crashes.\nSee ${s.project.prefix}-${other.number} @someone`);
      const labels = await db()
        .select()
        .from(issueLabel)
        .where(eq(issueLabel.issueId, row?.id as string));
      expect(labels.map((l) => l.labelId)).toEqual([bug.id]);
      expect(
        await db()
          .select()
          .from(issueRelation)
          .where(eq(issueRelation.issueId, row?.id as string)),
      ).toEqual([]);
      const [link] = await db()
        .select()
        .from(issueGithub)
        .where(eq(issueGithub.issueId, row?.id as string));
      expect(link).toMatchObject({ author: 'outsider', number: onGithub.number, twoWay: true });
      const activity = await db()
        .select()
        .from(activityEvent)
        .where(eq(activityEvent.issueId, row?.id as string));
      expect(activity.find((e) => e.kind === 'issue_created')?.data).toMatchObject({ via: 'github' });
      // The import writes nothing back.
      expect(github.writes.filter((w) => w.includes(s.repository.fullName))).toEqual([]);
    });

    it('leaves alone what was there before the sync, and a stranger’s issue on a public repository', async () => {
      const s = await synced({ private: false });
      const old = github.issue(s.repository, { user: github.user('old'), created_at: '2020-01-01T00:00:00Z' });
      const spam = github.issue(s.repository, { user: github.user('spam'), author_association: 'NONE' });
      const own = github.issue(s.repository, { user: github.user('maintainer'), author_association: 'MEMBER' });
      for (const found of [old, spam, own]) await told(s, found.number);
      expect((await issuesOf(s.project.id)).map((row) => row.title)).toEqual([own.title]);
    });

    it('publishes a new Thrustq issue once, and nothing made before the sync', async () => {
      const s = await workspaceWithOwner();
      await register(s);
      const before = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner });
      const repository = github.repository('acme/publish', { installationId: 300 });
      expect((await sync(s, repository)).status).toBe(201);
      const set = { ...s, repository } as Synced;

      const { onGithub, id } = await published(set, { description: 'Hello **there**', status: 'done' });
      await mutate(s.owner, s, 'issue.set_title', { issue_id: before.id, title: 'Edited old one' });
      await run();
      await run();
      expect(repository.issues.size).toBe(1);
      expect(onGithub).toMatchObject({ title: 'From Thrustq', state: 'closed', state_reason: 'completed' });
      expect(onGithub.body).toContain('Hello **there**');
      expect(onGithub.body).toContain(`<!-- thrustq:issue:${id} -->`);
      expect(await issuesOf(s.project.id)).toHaveLength(2);
    });

    it('sends nothing an import brought from another system', async () => {
      const s = await synced();
      const imported = (issueId: string, commentId: string | null = null) =>
        db()
          .insert(issueImportLink)
          .values({
            workspaceId: s.workspace.id,
            source: 'github',
            kind: commentId ? 'comment' : 'issue',
            externalId: commentId ?? issueId,
            issueId,
            commentId,
            importId: uuid7(),
          });

      const brought = uuid7();
      await mutate(s.owner, s, 'issue.create', { id: brought, project_id: s.project.id, title: 'Brought over' });
      await imported(brought);
      await run();
      await run();
      expect(s.repository.issues.size).toBe(0);

      const { id, onGithub } = await published(s);
      const commentId = uuid7();
      await mutate(s.owner, s, 'comment.create', { id: commentId, issue_id: id, body: 'Said elsewhere' });
      await imported(id, commentId);
      await run();
      await run();
      expect(onGithub.comments).toEqual([]);
    });

    it('keeps the fields of both sides together, and settles without a loop', async () => {
      const s = await synced();
      const account = github.user('member-gh');
      expect((await connect(s, s.member, account)).status).toBe(200);
      s.repository.assignable.add(account.login);
      await createLabel(db(), { workspaceId: s.workspace.id, name: 'bug' });
      const urgent = await createLabel(db(), { workspaceId: s.workspace.id, name: 'urgent' });
      const { id, onGithub } = await published(s);

      // Thrustq to GitHub.
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Renamed here' });
      await mutate(s.owner, s, 'issue.set_status', { issue_id: id, status: 'canceled' });
      await mutate(s.owner, s, 'issue.set_assignee', { issue_id: id, assignee_id: s.member });
      await mutate(s.owner, s, 'issue.add_label', { issue_id: id, label_id: urgent.id });
      await run();
      expect(onGithub).toMatchObject({ title: 'Renamed here', state: 'closed', state_reason: 'not_planned' });
      expect(onGithub.assignees.map((a) => a.login)).toEqual([account.login]);
      expect(onGithub.labels).toEqual([{ name: 'urgent' }]);

      // GitHub to Thrustq.
      Object.assign(onGithub, {
        title: 'Renamed there',
        body: 'New text',
        state: 'open',
        state_reason: 'reopened',
        labels: [{ name: 'urgent' }, { name: 'BUG' }],
        assignees: [],
      });
      await told(s, onGithub.number);
      expect(await issueById(id)).toMatchObject({
        title: 'Renamed there',
        description: 'New text',
        status: 'todo',
        assigneeId: null,
      });
      expect(await db().select().from(issueLabel).where(eq(issueLabel.issueId, id))).toHaveLength(2);

      const writes = github.writes.length;
      const seqBefore = await lastSeq(s.workspace.id);
      await run();
      await told(s, onGithub.number);
      expect(github.writes.length).toBe(writes);
      expect(await lastSeq(s.workspace.id)).toBe(seqBefore);
    });

    it('lets Thrustq win a field both sides changed', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Ours' });
      onGithub.title = 'Theirs';
      await told(s, onGithub.number);
      expect(onGithub.title).toBe('Ours');
      expect((await issueById(id)).title).toBe('Ours');
    });

    it('only brings issues over when the sync is one way', async () => {
      const s = await synced({ direction: 'import' });
      const onGithub = github.issue(s.repository, { user: github.user('a'), title: 'One way' });
      await told(s, onGithub.number);
      const [row] = await issuesOf(s.project.id);
      await mutate(s.owner, s, 'issue.set_title', { issue_id: row?.id, title: 'Changed here' });
      await mutate(s.owner, s, 'issue.create', { id: uuid7(), project_id: s.project.id, title: 'Stays here' });
      await run();
      expect(onGithub.title).toBe('One way');
      expect(s.repository.issues.size).toBe(1);
      expect(github.writes.filter((w) => w.includes(s.repository.fullName))).toEqual([]);
      onGithub.body = 'More';
      await told(s, onGithub.number);
      expect(await issueById(row?.id as string)).toMatchObject({ title: 'Changed here', description: 'More' });
    });

    it('keeps comments both ways, each owned by the side that wrote it', async () => {
      const s = await synced();
      const account = github.user('commenter');
      await connect(s, s.member, account);
      const { id, onGithub } = await published(s);

      const commentId = uuid7();
      await mutate(s.owner, s, 'comment.create', { id: commentId, issue_id: id, body: 'From here' });
      const theirs = github.comment(onGithub, account, 'From a member');
      const stranger = github.comment(onGithub, github.user('passer-by'), 'From a stranger');
      await told(s, onGithub.number);
      await told(s, onGithub.number);

      expect(onGithub.comments).toHaveLength(3);
      const posted = onGithub.comments.find((c) => c.performed_via_github_app?.id === APP_ID);
      expect(posted?.body).toContain('commented:\n\nFrom here');
      let rows = await commentsOf(id);
      expect(rows.map((c) => [c.body, c.authorId, c.externalAuthor])).toEqual(
        expect.arrayContaining([
          ['From here', s.owner, null],
          ['From a member', s.member, null],
          ['From a stranger', s.owner, 'passer-by'],
        ]),
      );
      expect(rows).toHaveLength(3);
      // The issue API, which agents and the mobile app read, says who wrote the stranger's too.
      const listed = await as(app, s.owner).get(`/api/issues/${id}/comments`);
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect(listed.body.items.map((c: Comment) => [c.body, c.external_author])).toEqual(
        expect.arrayContaining([
          ['From here', null],
          ['From a member', null],
          ['From a stranger', 'passer-by'],
        ]),
      );
      // The owner is told of a stranger's comment, though it is written in their name.
      const commented = await db()
        .select()
        .from(notification)
        .where(and(eq(notification.userId, s.owner), eq(notification.type, 'commented')));
      expect(commented.length).toBeGreaterThan(0);

      // Edits and deletions follow the side the comment was written on.
      theirs.body = 'Edited there';
      await mutate(s.owner, s, 'comment.edit', { comment_id: commentId, body: 'Edited here' });
      await told(s, onGithub.number);
      expect(posted?.body).toContain('Edited here');
      expect((await commentsOf(id)).map((c) => c.body)).toContain('Edited there');

      onGithub.comments = onGithub.comments.filter((c) => c.id !== stranger.id);
      await mutate(s.owner, s, 'comment.delete', { comment_id: commentId });
      await told(s, onGithub.number);
      await told(s, onGithub.number);
      rows = await commentsOf(id);
      expect(rows.map((c) => c.body)).toEqual(['Edited there']);
      expect(onGithub.comments.map((c) => c.body)).toEqual(['Edited there']);
    });

    it('sends nothing of a private time, even once the project is public again', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      await db().update(project).set({ access: 'private' }).where(eq(project.id, s.project.id));
      await db().execute(sql`insert into project_member (project_id, user_id) values (${s.project.id}, ${s.owner})`);
      const writes = github.writes.length;
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Secret title' });
      await mutate(s.owner, s, 'comment.create', { id: uuid7(), issue_id: id, body: 'Secret comment' });
      await mutate(s.owner, s, 'issue.create', { id: uuid7(), project_id: s.project.id, title: 'Secret issue' });
      await run();
      const state = githubAppStateSchema.parse(
        (await as(app, s.owner).get(at(s, '/api/integrations/github-app'))).body,
      );
      expect(state.syncs[0]?.paused).toBe('private_project');
      expect(github.writes.length).toBe(writes);

      await db().update(project).set({ access: 'public' }).where(eq(project.id, s.project.id));
      await run();
      await told(s, onGithub.number);
      expect(JSON.stringify([...s.repository.issues.values()])).not.toContain('Secret');
      expect(s.repository.issues.size).toBe(1);
      // What is written from now on goes out again.
      await mutate(s.owner, s, 'comment.create', { id: uuid7(), issue_id: id, body: 'Public again' });
      await run();
      expect(onGithub.comments.at(-1)?.body).toContain('Public again');
    });

    it('sends nothing edited in a private time, also one shorter than a run of the job', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      const commentId = uuid7();
      await mutate(s.owner, s, 'comment.create', { id: commentId, issue_id: id, body: 'Before' });
      await run();
      const writes = github.writes.length;

      await db().update(team).set({ access: 'private' }).where(eq(team.id, s.team.id));
      await db().execute(sql`insert into project_member (project_id, user_id) values (${s.project.id}, ${s.owner})
        on conflict do nothing`);
      await mutate(s.owner, s, 'comment.edit', { comment_id: commentId, body: 'Secret edit' });
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Secret title' });
      // Public again before the job ever saw it private.
      await db().update(team).set({ access: 'public' }).where(eq(team.id, s.team.id));
      await run();
      await told(s, onGithub.number);

      expect(github.writes.length).toBe(writes);
      expect(JSON.stringify([...s.repository.issues.values()])).not.toContain('Secret');
    });

    it('does not publish what another sync had brought in, once that one is removed', async () => {
      const s = await synced();
      const source = github.repository('acme/private-source', { installationId: 9001 });
      const imported = githubSyncSchema.parse((await sync(s, source, { direction: 'import' })).body);
      const theirs = github.issue(source, { user: github.user('insider'), title: 'Private repo secret' });
      await told({ ...s, repository: source }, theirs.number);
      const [row] = await issuesOf(s.project.id);
      expect(row?.title).toBe('Private repo secret');

      await as(app, s.owner).delete(at(s, `/api/integrations/github-app/syncs/${imported.id}`));
      await mutate(s.owner, s, 'issue.set_title', { issue_id: row?.id, title: 'Private repo secret, triaged' });
      await run();
      expect(s.repository.issues.size).toBe(0);
    });

    it('takes a resume after lost access as no answer about a public repository', async () => {
      const s = await synced();
      await db().update(githubSync).set({ lostAccess: true }).where(eq(githubSync.id, s.sync.id));
      await as(app, s.owner).post(at(s, `/api/integrations/github-app/syncs/${s.sync.id}/resume`), {});
      s.repository.private = false;
      await deliver(s.workspace.id, 'repository', { action: 'publicized', repository: repositoryOf(s.repository) });
      const state = githubAppStateSchema.parse(
        (await as(app, s.owner).get(at(s, '/api/integrations/github-app'))).body,
      );
      expect(state.syncs[0]?.paused).toBe('repository_public');
    });

    it('keeps the links when the repository was renamed and no delivery said so', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      github.repositories.delete(s.repository.fullName);
      (s.repository as { fullName: string }).fullName = `${s.repository.fullName}-renamed`;
      github.repositories.set(s.repository.fullName, s.repository);
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'After the rename' });
      await run();
      await run();
      expect(await db().select().from(issueGithub).where(eq(issueGithub.issueId, id))).toHaveLength(1);
      expect(onGithub.title).toBe('After the rename');
    });

    it('does not bring back an issue that was purged here', async () => {
      const s = await synced();
      const theirs = github.issue(s.repository, { user: github.user('x') });
      await told(s, theirs.number);
      const [row] = await issuesOf(s.project.id);
      await mutate(s.owner, s, 'issue.delete', { issue_id: row?.id });
      await app.get(TrashPurger).purge(s.owner, s.workspace.id, {});
      await told(s, theirs.number);
      await told(s, theirs.number);
      expect(await issuesOf(s.project.id)).toEqual([]);
    });

    it('removes a stranger’s comment after the owner it was written under has left', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      const theirs = github.comment(onGithub, github.user('passer-by'), 'password: hunter2');
      await told(s, onGithub.number);
      expect(await commentsOf(id)).toHaveLength(1);

      const second = await createWorkspaceMember(db(), { workspaceId: s.workspace.id, role: 'owner' });
      await db()
        .update(workspaceMember)
        .set({ removedAt: new Date() })
        .where(and(eq(workspaceMember.workspaceId, s.workspace.id), eq(workspaceMember.userId, s.owner)));
      await as(app, second.userId).post(at(s, '/api/integrations/github-app/take-over'), {});
      onGithub.comments = onGithub.comments.filter((c) => c.id !== theirs.id);
      await told(s, onGithub.number);
      expect(await commentsOf(id)).toEqual([]);
    });

    it('takes up a mark a run left behind when it died', async () => {
      const s = await synced();
      const id = uuid7();
      await mutate(s.owner, s, 'issue.create', { id, project_id: s.project.id, title: 'Survives' });
      github.failWith = 502;
      await run();
      github.failWith = null;
      // A run that died leaves its lease: the row is still marked, and due once the lease ends.
      const [row] = await db().select().from(githubSyncedIssue).where(eq(githubSyncedIssue.issueId, id));
      expect(row?.dirtyAt).not.toBeNull();
    });

    it('pauses when the team turns private or the repository public', async () => {
      const s = await synced();
      await db().update(team).set({ access: 'private' }).where(eq(team.id, s.team.id));
      const path = at(s, '/api/integrations/github-app');
      const state = async () => githubAppStateSchema.parse((await as(app, s.owner).get(path)).body).syncs[0];
      expect((await state())?.paused).toBe('private_project');
      await db().update(team).set({ access: 'public' }).where(eq(team.id, s.team.id));

      s.repository.private = false;
      await deliver(s.workspace.id, 'repository', { action: 'publicized', repository: repositoryOf(s.repository) });
      expect((await state())?.paused).toBe('repository_public');
      const resumed = await as(app, s.owner).post(at(s, `/api/integrations/github-app/syncs/${s.sync.id}/resume`), {});
      expect(githubSyncSchema.parse(resumed.body).paused).toBeNull();
    });

    it('unlinks an issue moved out of the project', async () => {
      const s = await synced();
      const elsewhere = await createProject(db(), { workspaceId: s.workspace.id, teamId: s.team.id });
      const { id, onGithub } = await published(s);
      await mutate(s.owner, s, 'issue.move', { issue_id: id, project_id: elsewhere.id });
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Elsewhere' });
      await run();
      expect(onGithub.title).toBe('From Thrustq');
      expect(await db().select().from(issueGithub).where(eq(issueGithub.issueId, id))).toEqual([]);
    });

    it('takes the link off an issue moved away and back before the job looked', async () => {
      const s = await synced();
      const hidden = await createProject(db(), { workspaceId: s.workspace.id, teamId: s.team.id, access: 'private' });
      await db().execute(sql`insert into project_member (project_id, user_id) values (${hidden.id}, ${s.owner})`);
      const { id, onGithub } = await published(s);
      await mutate(s.owner, s, 'issue.move', { issue_id: id, project_id: hidden.id });
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Written in private' });
      await mutate(s.owner, s, 'comment.create', {
        id: uuid7(),
        issue_id: id,
        body: 'Said in private',
        parent_id: null,
      });
      await mutate(s.owner, s, 'issue.move', { issue_id: id, project_id: s.project.id });
      await run();
      await run();
      expect(onGithub.title).toBe('From Thrustq');
      expect(onGithub.comments).toEqual([]);
      expect(await db().select().from(issueGithub).where(eq(issueGithub.issueId, id))).toEqual([]);
      expect(s.repository.issues.size).toBe(1);
    });

    it('sends nothing of an issue that moves away while the job is asking GitHub', async () => {
      const s = await synced();
      const hidden = await createProject(db(), { workspaceId: s.workspace.id, teamId: s.team.id, access: 'private' });
      await db().execute(sql`insert into project_member (project_id, user_id) values (${hidden.id}, ${s.owner})`);
      const { id, onGithub } = await published(s);
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Still public' });
      github.before = async (method, path) => {
        if (method !== 'GET' || !path.endsWith('/comments')) return;
        github.before = null;
        await mutate(s.owner, s, 'issue.move', { issue_id: id, project_id: hidden.id });
        await mutate(s.owner, s, 'comment.create', { id: uuid7(), issue_id: id, body: 'Private', parent_id: null });
      };
      await run();
      await run();
      expect(github.before).toBeNull();
      expect(onGithub.comments).toEqual([]);
      expect(await db().select().from(issueGithub).where(eq(issueGithub.issueId, id))).toEqual([]);
    });

    it('asks again about a repository that was taken away and given back', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      const about = { installation: { id: s.repository.installationId } };
      await deliver(s.workspace.id, 'installation_repositories', {
        ...about,
        action: 'removed',
        repositories_removed: [{ id: s.repository.id }],
      });
      s.repository.private = false;
      await deliver(s.workspace.id, 'installation_repositories', {
        ...about,
        action: 'added',
        repositories_added: [{ id: s.repository.id, full_name: s.repository.fullName, private: false }],
      });
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Still ours' });
      await run();
      const state = githubAppStateSchema.parse(
        (await as(app, s.owner).get(at(s, '/api/integrations/github-app'))).body,
      );
      expect(state.syncs[0]?.paused).toBe('repository_public');
      expect(onGithub.title).toBe('From Thrustq');
    });

    it('does not let GitHub overwrite what was written in a private time', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      await db().update(project).set({ access: 'private' }).where(eq(project.id, s.project.id));
      await db().execute(sql`insert into project_member (project_id, user_id) values (${s.project.id}, ${s.owner})`);
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Rewritten in private' });
      await db().update(project).set({ access: 'public' }).where(eq(project.id, s.project.id));
      await run();
      onGithub.title = 'Renamed there';
      onGithub.body = 'Described there';
      await told(s, onGithub.number);
      expect(await issueById(id)).toMatchObject({ title: 'Rewritten in private', description: 'Described there' });
      expect(onGithub.title).toBe('Renamed there');
      // Written again since, it goes to GitHub as any change does.
      await mutate(s.owner, s, 'issue.set_title', { issue_id: id, title: 'Said in public' });
      await run();
      expect(onGithub.title).toBe('Said in public');
      onGithub.title = 'Answered there';
      await told(s, onGithub.number);
      expect((await issueById(id)).title).toBe('Answered there');
    });

    it('keeps what is to be published while the repository is out of reach', async () => {
      const s = await synced();
      const about = { installation: { id: s.repository.installationId } };
      await db().update(githubSync).set({ lostAccess: true }).where(eq(githubSync.id, s.sync.id));
      const id = uuid7();
      await mutate(s.owner, s, 'issue.create', { id, project_id: s.project.id, title: 'Waits' });
      await run();
      await deliver(s.workspace.id, 'installation_repositories', {
        ...about,
        action: 'added',
        repositories_added: [{ id: s.repository.id, full_name: s.repository.fullName, private: true }],
      });
      await db().update(githubSyncedIssue).set({ dirtyAt: new Date() }).where(eq(githubSyncedIssue.issueId, id));
      await run();
      expect([...s.repository.issues.values()].map((i) => i.title)).toEqual(['Waits']);
    });

    it('sends the newer text of a comment it finds already posted', async () => {
      const s = await synced();
      const { id, onGithub } = await published(s);
      const commentId = uuid7();
      await mutate(s.owner, s, 'comment.create', { id: commentId, issue_id: id, body: 'First', parent_id: null });
      await run();
      // As after a run that posted it and died before writing the id down.
      await db()
        .update(githubSyncedComment)
        .set({ githubCommentId: null })
        .where(eq(githubSyncedComment.commentId, commentId));
      await mutate(s.owner, s, 'comment.edit', { comment_id: commentId, body: 'Second' });
      await run();
      expect(onGithub.comments).toHaveLength(1);
      expect(onGithub.comments[0]?.body).toContain('Second');
    });

    it('finds what a lost delivery was about', async () => {
      const s = await synced();
      const onGithub = github.issue(s.repository, { user: github.user('quiet'), title: 'Never delivered' });
      await db()
        .update(githubSync)
        .set({ sweptAt: new Date(Date.now() - 3_600_000) })
        .where(eq(githubSync.id, s.sync.id));
      await run();
      expect((await issuesOf(s.project.id)).map((row) => row.title)).toEqual([onGithub.title]);
    });

    it('waits and tries again when GitHub is down', async () => {
      const s = await synced();
      const id = uuid7();
      await mutate(s.owner, s, 'issue.create', { id, project_id: s.project.id, title: 'Later' });
      github.failWith = 502;
      await run();
      github.failWith = null;
      const [row] = await db().select().from(githubSyncedIssue).where(eq(githubSyncedIssue.issueId, id));
      expect(row?.attempts).toBe(1);
      await db().update(githubSyncedIssue).set({ dirtyAt: new Date() }).where(eq(githubSyncedIssue.issueId, id));
      await run();
      expect([...s.repository.issues.values()].map((i) => i.title)).toEqual(['Later']);
    });

    it('takes the links off when the sync is removed', async () => {
      const s = await synced();
      const { id } = await published(s);
      const answer = await as(app, s.owner).delete(at(s, `/api/integrations/github-app/syncs/${s.sync.id}`));
      expect(githubAppStateSchema.parse(answer.body).syncs).toEqual([]);
      expect(await db().select().from(issueGithub).where(eq(issueGithub.issueId, id))).toEqual([]);
      const gone = await db()
        .select()
        .from(change)
        .where(and(eq(change.workspaceId, s.workspace.id), eq(change.entity, 'issue_github'), eq(change.op, 'delete')));
      expect(gone).toHaveLength(1);
    });

    it('does nothing once the owner who connected it is no owner, until another takes it over', async () => {
      const s = await synced();
      const second = await createWorkspaceMember(db(), { workspaceId: s.workspace.id, role: 'owner' });
      await db()
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, s.workspace.id), eq(workspaceMember.userId, s.owner)));
      expect((await deliver(s.workspace.id, 'ping', {})).status).toBe(403);
      const taken = await as(app, second.userId).post(at(s, '/api/integrations/github-app/take-over'), {});
      expect(githubAppSchema.parse(taken.body).paused).toBe(false);
      expect((await deliver(s.workspace.id, 'ping', {})).status).toBe(200);
    });
  });

  describe('pull requests and commits', () => {
    const pullRequest = (s: Synced, title: string, values: object = {}) => ({
      action: 'opened',
      pull_request: {
        number: 5,
        title,
        body: null,
        state: 'open',
        draft: false,
        merged: false,
        html_url: `https://github.com/${s.repository.fullName}/pull/5`,
        updated_at: new Date().toISOString(),
        user: { login: 'dev' },
        author_association: 'OWNER',
        head: { ref: 'work', sha: 'a'.repeat(40), repo: { full_name: s.repository.fullName } },
        base: { ref: 'main' },
      },
      repository: repositoryOf(s.repository),
      installation: { id: s.repository.installationId },
      ...values,
    });

    it('links, comments back once and shows checks and reviews', async () => {
      const s = await synced();
      const row = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner, title: 'Fix login' });
      const key = `${s.project.prefix}-${row.number}`;
      expect((await deliver(s.workspace.id, 'pull_request', pullRequest(s, `Closes ${key}`))).status).toBe(200);
      await run();
      await run();
      const comments = () => s.repository.linkbacks.get('pr-5') ?? [];
      expect(comments()).toHaveLength(1);
      expect(comments()[0]?.body).toContain(`[${key}](${APP_URL}/${s.workspace.slug}/issue/${key}) Fix login`);
      expect((await issueById(row.id)).status).toBe('in_progress');

      s.repository.checkRuns.set('a'.repeat(40), [{ status: 'completed', conclusion: 'failure' }]);
      s.repository.reviews.set(5, [{ user: github.user('reviewer'), state: 'APPROVED', author_association: 'MEMBER' }]);
      await deliver(s.workspace.id, 'check_suite', {
        action: 'completed',
        check_suite: { head_sha: 'a'.repeat(40) },
        repository: repositoryOf(s.repository),
      });
      await run();
      const [link] = await db().select().from(issueGitLink).where(eq(issueGitLink.issueId, row.id));
      expect(link).toMatchObject({ checks: 'failure', review: 'approved' });

      // No longer named: the comment says so.
      await deliver(s.workspace.id, 'pull_request', pullRequest(s, 'Something else', { action: 'edited' }));
      await run();
      expect(comments()).toHaveLength(1);
      expect(comments()[0]?.body).toContain('No Thrustq issue is linked');
    });

    it('tells an issue’s followers that the checks failed, once for a commit', async () => {
      const s = await synced({ direction: 'import' });
      const named = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner });
      const mentioned = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner });
      for (const issueId of [named.id, mentioned.id]) {
        await createIssueSubscription(db(), { userId: s.member, issueId });
      }
      const title = `Closes ${s.project.prefix}-${named.number}`;
      const body = `Has to do with ${s.project.prefix}-${mentioned.number}`;
      const head = (sha: string) => ({ ref: 'work', sha, repo: { full_name: s.repository.fullName } });
      const at = (sha: string, values: object = {}) => {
        const event = pullRequest(s, title, { action: 'synchronize' });
        return { ...event, pull_request: { ...event.pull_request, body, head: head(sha), ...values } };
      };
      const checked = async (sha: string, conclusion: string) => {
        s.repository.checkRuns.set(sha, [{ status: 'completed', conclusion }]);
        await deliver(s.workspace.id, 'check_suite', {
          action: 'completed',
          check_suite: { head_sha: sha },
          repository: repositoryOf(s.repository),
        });
        await run();
      };
      const told = async (issueId: string) =>
        (await db().select().from(notification).where(eq(notification.issueId, issueId)))
          .filter((n) => n.userId === s.member)
          .map((n) => [n.type, n.data.result]);

      const [first, second] = ['b'.repeat(40), 'c'.repeat(40)];
      await deliver(s.workspace.id, 'pull_request', at(first));
      await checked(first, 'success');
      expect(await told(named.id)).toEqual([]);
      await checked(first, 'failure');
      await checked(first, 'failure');
      expect(await told(named.id)).toEqual([['pull_request', 'checks_failed']]);
      expect(await told(mentioned.id)).toEqual([]);

      // The next commit fails too, before its pending checks were ever read.
      await deliver(s.workspace.id, 'pull_request', at(second));
      await checked(second, 'failure');
      expect(await told(named.id)).toHaveLength(2);

      // A closed pull request's checks are no news.
      const third = 'd'.repeat(40);
      await deliver(s.workspace.id, 'pull_request', at(third, { state: 'closed' }));
      await checked(third, 'failure');
      expect((await told(named.id)).filter(([, result]) => result === 'checks_failed')).toHaveLength(2);
    });

    it('keeps the title of a private project’s issue out of GitHub', async () => {
      const s = await synced({ direction: 'import' });
      await db().update(project).set({ access: 'private' }).where(eq(project.id, s.project.id));
      const row = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner, title: 'Secret plan' });
      await deliver(s.workspace.id, 'pull_request', pullRequest(s, `Closes ${s.project.prefix}-${row.number}`));
      await run();
      const [posted] = s.repository.linkbacks.get('pr-5') ?? [];
      expect(posted?.body).toContain(`${s.project.prefix}-${row.number}`);
      expect(posted?.body).not.toContain('Secret plan');
    });

    it('does not say where an issue moved to, once that is a private project', async () => {
      const s = await synced({ direction: 'import' });
      const hidden = await createProject(db(), { workspaceId: s.workspace.id, teamId: s.team.id, access: 'private' });
      await db().execute(sql`insert into project_member (project_id, user_id) values (${hidden.id}, ${s.owner})`);
      const id = uuid7();
      await mutate(s.owner, s, 'issue.create', { id, project_id: s.project.id, title: 'Moved' });
      const { number } = await issueById(id);
      await mutate(s.owner, s, 'issue.move', { issue_id: id, project_id: hidden.id });
      await deliver(s.workspace.id, 'pull_request', pullRequest(s, `Closes ${s.project.prefix}-${number}`));
      await run();
      expect(s.repository.linkbacks.get('pr-5') ?? []).toEqual([]);
    });

    it('comments on a pushed commit, unless the owner turned that off', async () => {
      const s = await synced();
      const row = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner });
      const push_ = (sha: string) => ({
        ref: 'refs/heads/main',
        repository: repositoryOf(s.repository),
        installation: { id: s.repository.installationId },
        commits: [
          {
            id: sha,
            message: `fixes ${s.project.prefix}-${row.number}`,
            url: `https://github.com/${s.repository.fullName}/commit/${sha}`,
          },
        ],
      });
      await deliver(s.workspace.id, 'push', push_('b'.repeat(40)));
      await run();
      expect(s.repository.linkbacks.get('b'.repeat(40))).toHaveLength(1);
      await as(app, s.owner).patch(at(s, '/api/integrations/github-app'), { linkComments: false });
      await deliver(s.workspace.id, 'push', push_('c'.repeat(40)));
      await run();
      expect(s.repository.linkbacks.get('c'.repeat(40))).toBeUndefined();
    });
  });

  describe('a member’s GitHub account', () => {
    it('is connected by their own sign-in, to one member only', async () => {
      const s = await workspaceWithOwner();
      const path = at(s, '/api/me/github-account');
      expect(githubAccountSchema.parse((await as(app, s.member).get(path)).body)).toEqual({
        available: false,
        login: null,
      });
      await register(s);
      const started = await as(app, s.member).post(at(s, '/api/me/github-account/authorize'), {});
      expect(new URL(githubAuthorizeSchema.parse(started.body).url).searchParams.get('redirect_uri')).toBe(
        `${APP_URL}/${s.workspace.slug}/settings/profile`,
      );
      const account = github.user('me');
      const connected = await connect(s, s.member, account);
      expect(githubAccountSchema.parse(connected.body)).toEqual({ available: true, login: 'me' });
      expect((await connect(s, s.owner, account)).status).toBe(409);
      expect(githubAccountSchema.parse((await as(app, s.member).delete(path)).body).login).toBeNull();
    });
  });

  describe('with GITHUB_APP off', () => {
    afterEach(() => {
      config.GITHUB_APP = 'on';
      github.before = null;
    });

    /** Every route of the two controllers of the app and of its webhook, from the OpenAPI document. */
    function routes() {
      return Object.entries(openApiDocument(app).paths)
        .filter(([path]) => /^\/api\/(integrations\/github-app|me\/github-account)(\/|$)/.test(path))
        .flatMap(([path, operations]) =>
          Object.keys(operations).map((method) => ({
            method: method as 'get' | 'post' | 'put' | 'patch' | 'delete',
            path,
          })),
        );
    }

    it('answers 404 on every route, to the owner of an app that is already there', async () => {
      const s = await synced();
      const fresh = await workspaceWithOwner();
      const states = (await db().select().from(githubState)).length;
      config.GITHUB_APP = 'off';

      const all = routes();
      expect(all).toHaveLength(15);
      for (const { method, path } of all) {
        for (const who of [s, fresh]) {
          const url = at(who, path.replace('{workspaceId}', who.workspace.id).replace('{syncId}', s.sync.id));
          const answer = await as(app, who.owner)[method](url);
          expect(answer.status, `${method} ${path}`).toBe(404);
        }
      }

      expect(await db().select().from(githubState)).toHaveLength(states);
      expect(await db().select().from(githubApp).where(eq(githubApp.workspaceId, fresh.workspace.id))).toEqual([]);
      expect(await db().select().from(githubSync).where(eq(githubSync.id, s.sync.id))).toHaveLength(1);
    });

    it('takes no delivery, also a correctly signed one', async () => {
      const s = await synced();
      const row = await createIssue(db(), { projectId: s.project.id, creatorId: s.owner });
      const onGithub = github.issue(s.repository, { user: github.user('late'), title: 'Sent while off' });
      config.GITHUB_APP = 'off';

      const marked = await deliver(s.workspace.id, 'issues', {
        action: 'opened',
        issue: { number: onGithub.number, created_at: onGithub.created_at },
        repository: repositoryOf(s.repository),
        installation: { id: s.repository.installationId },
      });
      expect(marked.status).toBe(404);
      const pushed = await deliver(s.workspace.id, 'push', {
        ref: 'refs/heads/main',
        repository: repositoryOf(s.repository),
        installation: { id: s.repository.installationId },
        commits: [
          {
            id: 'd'.repeat(40),
            message: `fixes ${s.project.prefix}-${row.number}`,
            url: `https://github.com/${s.repository.fullName}/commit/${'d'.repeat(40)}`,
          },
        ],
      });
      expect(pushed.status).toBe(404);

      expect(await db().select().from(githubSyncedIssue).where(eq(githubSyncedIssue.syncId, s.sync.id))).toEqual([]);
      expect(await db().select().from(issueGitLink).where(eq(issueGitLink.issueId, row.id))).toEqual([]);
    });

    it('asks GitHub nothing from the job, whatever waits to be sent', async () => {
      const s = await synced();
      config.GITHUB_APP = 'off';
      const asked: string[] = [];
      github.before = async (method, path) => {
        asked.push(`${method} ${path}`);
      };
      await mutate(s.owner, s, 'issue.create', { id: uuid7(), project_id: s.project.id, title: 'Stays here' });
      await run();
      expect(asked).toEqual([]);
      expect(s.repository.issues.size).toBe(0);
    });

    it('keeps no schedule of the job, also one written while it was on', async () => {
      const scheduled = async (value: 'on' | 'off') => {
        const started = await startApp(loadConfig({ ...environment(), JOBS_RUNNER: 'on', GITHUB_APP: value }));
        try {
          const schedules = await started.get(Jobs).jobRunner?.queue.getSchedules();
          return schedules?.map((schedule) => schedule.name) ?? [];
        } finally {
          await started.close();
        }
      };
      expect(await scheduled('on')).toContain('github.sync');
      expect(await scheduled('off')).not.toContain('github.sync');
    });
  });

  async function lastSeq(workspaceId: string): Promise<number> {
    const { rows } = await db().execute<{ last: string }>(
      sql`select last_seq as last from workspace_counter where workspace_id = ${workspaceId}`,
    );
    return Number(rows[0]?.last);
  }

  it('makes no label GitHub has and Thrustq lacks', async () => {
    const s = await synced();
    const onGithub = github.issue(s.repository, { user: github.user('x'), labels: [{ name: 'brand-new' }] });
    await told(s, onGithub.number);
    expect(await db().select().from(label).where(eq(label.workspaceId, s.workspace.id))).toEqual([]);
  });
});
