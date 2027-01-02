import 'reflect-metadata';
import type { INestApplication, LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type DataImport, dataImportSchema, type StartDataImport } from '@thrustq/shared/data-import';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import {
  comment,
  issue,
  issueImport,
  issueImportLink,
  issueLabel,
  issueRelation,
  label,
  notification,
  teamStatus,
  workspaceMember,
} from '../database/schema.js';
import { cleanUp } from '../jobs/cleanup.js';
import { as } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { LINEAR_API_URL } from './linear-source.js';
import { IMPORT_FETCH } from './source-http.js';

// The import from GitHub and Linear end to end (docs/guides/import-in-app.md): the endpoints, the real background jobs
// and the real mutations, against fakes of the two APIs. No account and no network.

const GITHUB_TOKEN = 'github_pat_FAKE_never_stored_in_plain_text_1234567890';
const LINEAR_TOKEN = 'lin_api_FAKE_never_stored_in_plain_text_0987654321';

interface FakeComment {
  id: number;
  issue: number;
  by: string;
  body: string;
}

interface FakeIssue {
  number: number;
  title: string;
  body?: string;
  state?: 'open' | 'closed';
  reason?: string;
  labels?: string[];
  assignee?: string;
  pull?: boolean;
}

function fakeGithub() {
  const state = {
    token: GITHUB_TOKEN,
    repository: 'acme/web',
    issues: [] as FakeIssue[],
    comments: [] as FakeComment[],
    /** Held answers: the read of the issues waits for this. */
    gate: null as Promise<void> | null,
    requests: 0,
  };
  const api = `https://api.github.com/repos/${state.repository}`;
  const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  /** Two items to a page, so that every list is paged. */
  const paged = (url: URL, items: unknown[]) => {
    const at = Number(url.searchParams.get('page') ?? 1);
    const next = new URL(url);
    next.searchParams.set('page', String(at + 1));
    return json(items.slice((at - 1) * 2, at * 2), at * 2 < items.length ? { link: `<${next}>; rel="next"` } : {});
  };
  const row = (entry: FakeIssue) => ({
    id: 9000 + entry.number,
    number: entry.number,
    title: entry.title,
    body: entry.body ?? '',
    state: entry.state ?? 'open',
    state_reason: entry.reason ?? null,
    repository_url: api,
    html_url: `https://github.com/${state.repository}/issues/${entry.number}`,
    created_at: `2025-01-${String(entry.number).padStart(2, '0')}T10:00:00Z`,
    closed_at: entry.state === 'closed' ? '2025-03-01T10:00:00Z' : null,
    user: { login: 'opener' },
    labels: (entry.labels ?? []).map((name) => ({ name, color: 'd73a4a' })),
    assignees: entry.assignee ? [{ login: entry.assignee }] : [],
    ...(entry.pull ? { pull_request: {} } : {}),
  });

  const handle = async (url: URL, init: RequestInit): Promise<Response> => {
    state.requests++;
    const authorization = new Headers(init.headers).get('authorization');
    if (authorization !== `Bearer ${state.token}`) return json({ message: 'Bad credentials' }, {}, 401);
    if (url.pathname === '/user/repos') {
      return json([{ full_name: state.repository, private: true, has_issues: true }]);
    }
    const base = `/repos/${state.repository}/issues`;
    if (url.pathname === base) {
      await state.gate;
      return paged(url, state.issues.map(row));
    }
    if (url.pathname === `${base}/comments`) {
      return paged(
        url,
        state.comments.map((entry) => ({
          id: entry.id,
          issue_url: `${api}/issues/${entry.issue}`,
          html_url: `https://github.com/${state.repository}/issues/${entry.issue}#issuecomment-${entry.id}`,
          user: { login: entry.by },
          body: entry.body,
          created_at: '2025-02-01T10:00:00Z',
        })),
      );
    }
    return json({ message: 'Not Found' }, {}, 404);
  };
  return { state, handle };
}

/** A small Linear: one team, two issues (a parent and its sub-issue), a relation, and comments of two pages. */
function fakeLinear() {
  const end = { hasNextPage: false, endCursor: null };
  const node = (n: number, extra: Record<string, unknown>) => ({
    id: `lin-issue-${n}`,
    identifier: `ENG-${n}`,
    title: `Linear issue ${n}`,
    description: `Body ${n}`,
    url: `https://linear.app/acme/issue/ENG-${n}/linear-issue-${n}`,
    createdAt: `2025-04-0${n}T10:00:00.000Z`,
    completedAt: null,
    canceledAt: null,
    archivedAt: null,
    trashed: false,
    dueDate: null,
    priority: 0,
    estimate: null,
    state: { id: 'state-todo', name: 'Todo', type: 'unstarted' },
    team: { key: 'ENG', name: 'Engineering' },
    project: null,
    cycle: null,
    assignee: null,
    creator: { name: 'Lee', displayName: 'lee' },
    parent: null,
    labels: { nodes: [], pageInfo: end },
    relations: { nodes: [], pageInfo: end },
    comments: { nodes: [], pageInfo: end },
    ...extra,
  });
  const reply = (id: string, body: string, parent: string | null) => ({
    id,
    body,
    createdAt: id === 'c1' ? '2025-05-01T10:00:00.000Z' : '2025-05-02T10:00:00.000Z',
    url: `https://linear.app/acme/issue/ENG-1/linear-issue-1#comment-${id}`,
    parent: parent ? { id: parent } : null,
    user: { name: 'Lee', displayName: 'lee' },
    botActor: null,
    externalUser: null,
  });
  const issues = [
    node(1, {
      priority: 2,
      estimate: 3,
      dueDate: '2025-06-30',
      state: { id: 'state-review', name: 'In Review', type: 'started' },
      assignee: { id: 'lin-user', name: 'Mona Member', displayName: 'mona', email: 'mona@example.test' },
      comments: { nodes: [reply('c1', 'First', null)], pageInfo: { hasNextPage: true, endCursor: 'more' } },
      relations: {
        nodes: [
          {
            type: 'blocks',
            issue: { id: 'lin-issue-1', identifier: 'ENG-1' },
            relatedIssue: { id: 'lin-issue-2', identifier: 'ENG-2' },
          },
        ],
        pageInfo: end,
      },
    }),
    node(2, { parent: { id: 'lin-issue-1', identifier: 'ENG-1' } }),
  ];
  const handle = async (_url: URL, init: RequestInit): Promise<Response> => {
    const answer = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (new Headers(init.headers).get('authorization') !== LINEAR_TOKEN) {
      return answer({ errors: [{ message: 'no', extensions: { code: 'AUTHENTICATION_ERROR' } }] }, 401);
    }
    const { operationName, variables } = JSON.parse(String(init.body)) as {
      operationName: string;
      variables: { after?: string | null };
    };
    if (operationName === 'Teams') {
      return answer({
        data: { teams: { nodes: [{ id: 'team-1', key: 'ENG', name: 'Engineering', private: false }], pageInfo: end } },
      });
    }
    if (operationName === 'Issues') {
      const at = variables.after ? 1 : 0;
      return answer({
        data: {
          issues: {
            nodes: issues.slice(at, at + 1),
            pageInfo: { hasNextPage: at === 0, endCursor: at === 0 ? 'next' : null },
          },
        },
      });
    }
    if (operationName === 'IssueMore_comments') {
      return answer({ data: { issue: { comments: { nodes: [reply('c2', 'A reply', 'c1')], pageInfo: end } } } });
    }
    return answer({ errors: [{ message: 'unknown' }] }, 400);
  };
  return { handle };
}

describe.runIf(hasTestDatabase)('import from GitHub and Linear', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let github = fakeGithub();
  const linear = fakeLinear();
  let logged = '';

  const collect = (...parts: unknown[]) => {
    logged += `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}\n`;
  };
  const logger: LoggerService = {
    log: collect,
    error: collect,
    warn: collect,
    debug: collect,
    verbose: collect,
    fatal: collect,
  };

  beforeAll(async () => {
    const write = (chunk: string | Uint8Array) => {
      logged += chunk.toString();
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(write);
    vi.spyOn(process.stderr, 'write').mockImplementation(write);
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      JOBS_RUNNER: 'on',
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
    });
    const fetchFake = (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      return String(url) === LINEAR_API_URL ? linear.handle(url, init) : github.handle(url, init);
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(IMPORT_FETCH)
      .useValue(fetchFake)
      .compile();
    app = configureApp(module.createNestApplication({ logger }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    github = fakeGithub();
    github.state.issues = [
      { number: 1, title: 'Login breaks', body: 'Steps', labels: ['bug', 'ui', 'wontfix'], assignee: 'mona' },
      { number: 2, title: 'Part of the fix', body: 'Part of #1', state: 'closed', reason: 'completed' },
      { number: 3, title: 'Not now', state: 'closed', reason: 'not_planned' },
      { number: 4, title: 'A pull request', pull: true },
    ];
    github.state.comments = [
      { id: 501, issue: 1, by: 'opener', body: 'Seen it too' },
      { id: 502, issue: 4, by: 'opener', body: 'On the pull request' },
      { id: 503, issue: 1, by: 'mona', body: 'Fixing' },
    ];
  });

  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const person = async (name: string, role: 'owner' | 'member', email?: string) => {
      const { id } = await createUser(database.db, { name, ...(email ? { email } : {}) });
      await createWorkspaceMember(database.db, { workspaceId, userId: id, role });
      return id;
    };
    const owner = await person('Olivia Owner', 'owner');
    const member = await person('mona', 'member');
    const team = await createTeam(database.db, { workspaceId, estimateScale: 'fibonacci' });
    await createTeamMember(database.db, { teamId: team.id, userId: member });
    const project = await createProject(database.db, { teamId: team.id });
    const outsider = (await createUser(database.db)).id;
    return { workspaceId, owner, member, team, project, outsider, person };
  }
  type World = Awaited<ReturnType<typeof world>>;

  const path = (workspaceId: string, rest = '') => `/api/imports${rest}?workspace_id=${workspaceId}`;

  const call = async (w: World, rest: string, body?: unknown, userId = w.owner): Promise<DataImport> => {
    const client = as(app, userId);
    const response = await (body === undefined
      ? client.get(path(w.workspaceId, rest))
      : client.post(path(w.workspaceId, rest), body));
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    expect(response.text).not.toContain(GITHUB_TOKEN);
    expect(response.text).not.toContain(LINEAR_TOKEN);
    return dataImportSchema.parse(response.body);
  };

  const create = (w: World, source: 'github' | 'linear' = 'github') =>
    call(w, '', { source, token: source === 'github' ? GITHUB_TOKEN : LINEAR_TOKEN });

  const until = (w: World, id: string, status: DataImport['status']) =>
    vi.waitFor(
      async () => {
        const found = await call(w, `/${id}`);
        expect(found.status, JSON.stringify(found)).toBe(status);
        return found;
      },
      { timeout: 20_000, interval: 100 },
    );

  const scanned = async (w: World, source: 'github' | 'linear' = 'github') => {
    const made = await create(w, source);
    await call(w, `/${made.id}/scan`, { containerId: made.containers[0]?.id });
    return until(w, made.id, 'ready');
  };

  /** The mapping the screen starts with: every suggestion taken. */
  const suggestedMapping = (w: World, ready: DataImport): StartDataImport => ({
    projectId: w.project.id,
    statuses: (ready.preview?.states ?? []).map((state) => ({ key: state.key, status: state.suggested })),
    labels: [],
    people: (ready.preview?.people ?? []).flatMap((entry) =>
      entry.suggestedUserId ? [{ key: entry.key, userId: entry.suggestedUserId }] : [],
    ),
  });

  const imported = async (w: World, mapping?: (ready: DataImport) => StartDataImport) => {
    const ready = await scanned(w);
    await call(w, `/${ready.id}/start`, mapping?.(ready) ?? suggestedMapping(w, ready));
    return until(w, ready.id, 'done');
  };

  const issuesOf = (w: World) =>
    database.db.select().from(issue).where(eq(issue.projectId, w.project.id)).orderBy(asc(issue.number));

  const stored = async (id: string) => (await database.db.select().from(issueImport).where(eq(issueImport.id, id)))[0];

  /** Every row of every table, as text: a token kept anywhere in the database would be in it. */
  async function dump(): Promise<string> {
    const { rows: tables } = await database.db.execute<{ name: string }>(
      sql`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    let all = '';
    for (const { name } of tables) {
      const { rows } = await database.db.execute<{ line: string }>(sql`select t::text as line from ${sql.raw(name)} t`);
      all += rows.map((row) => row.line).join('\n');
    }
    return all;
  }

  const expectNoToken = (text: string) => {
    for (const token of [GITHUB_TOKEN, LINEAR_TOKEN]) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(Buffer.from(token).toString('hex'));
      expect(text).not.toContain(Buffer.from(token).toString('base64'));
    }
  };

  it('previews a repository without writing anything, and keeps the token only encrypted', async () => {
    const w = await world();
    const made = await create(w);
    expect(made).toMatchObject({
      status: 'connected',
      mine: true,
      containers: [{ id: 'acme/web', name: 'acme/web', private: true }],
    });
    expect((await stored(made.id))?.tokenEncrypted).toBeInstanceOf(Buffer);
    expectNoToken(await dump());

    await call(w, `/${made.id}/scan`, { containerId: 'acme/web' });
    const { preview } = await until(w, made.id, 'ready');
    expect(preview?.counts).toEqual({
      issues: 3,
      comments: 2,
      subIssues: 1,
      alreadyImported: 0,
      pullRequestsSkipped: 1,
    });
    expect(preview?.states.map((state) => [state.key, state.suggested])).toEqual([
      ['open', 'todo'],
      ['completed', 'done'],
      ['not_planned', 'canceled'],
    ]);
    expect(preview?.labels.map((entry) => entry.name)).toEqual(['bug', 'ui', 'wontfix']);
    expect(preview?.people).toEqual([{ key: 'mona', name: 'mona', count: 1, suggestedUserId: w.member }]);
    expect(await issuesOf(w)).toHaveLength(0);
    expectNoToken(await dump());
    expectNoToken(logged);
  });

  it('imports with the mapping given, then drops the token', async () => {
    const w = await world();
    const bug = await createLabel(database.db, { workspaceId: w.workspaceId, name: 'Defect' });
    const done = await imported(w, (ready) => ({
      ...suggestedMapping(w, ready),
      statuses: [
        { key: 'open', status: 'in_progress' },
        { key: 'completed', status: 'done' },
        { key: 'not_planned', status: 'canceled' },
      ],
      labels: [
        { key: 'bug', action: 'map', labelId: bug.id },
        { key: 'wontfix', action: 'skip' },
      ],
    }));

    expect(done.report).toEqual({
      issuesCreated: 3,
      issuesSkipped: 0,
      commentsCreated: 2,
      labelsCreated: 1,
      unassigned: 0,
      failed: 0,
      failures: [],
    });
    const rows = await issuesOf(w);
    expect(rows.map((row) => [row.title, row.status, row.assigneeId])).toEqual([
      ['Login breaks', 'in_progress', w.member],
      ['Part of the fix', 'done', null],
      ['Not now', 'canceled', null],
    ]);
    expect(rows[1]?.parentId).toBe(rows[0]?.id);
    expect(rows[0]?.description).toMatch(/^Imported from GitHub #1 · https:\/\/github\.com\/acme\/web\/issues\/1\n/);
    expect(rows[0]?.createdAt.toISOString()).toBe('2025-01-01T10:00:00.000Z');
    const labels = await database.db
      .select({ name: label.name })
      .from(issueLabel)
      .innerJoin(label, eq(label.id, issueLabel.labelId))
      .where(eq(issueLabel.issueId, rows[0]?.id ?? ''));
    expect(labels.map((row) => row.name).sort()).toEqual(['Defect', 'ui']);
    const comments = await database.db
      .select()
      .from(comment)
      .where(eq(comment.issueId, rows[0]?.id ?? ''))
      .orderBy(asc(comment.createdAt), asc(comment.id));
    expect(comments.map((row) => row.body.split('\n')[0])).toEqual([
      expect.stringContaining('**@opener** commented on 2025-02-01'),
      expect.stringContaining('**@mona** commented on 2025-02-01'),
    ]);
    // The person it was assigned to is not told: these issues are old news.
    expect(await database.db.select().from(notification).where(eq(notification.userId, w.member))).toEqual([]);

    const row = await stored(done.id);
    expect(row).toMatchObject({ status: 'done', tokenEncrypted: null, tokenExpiresAt: null });
    expectNoToken(await dump());
    expectNoToken(logged);
    const list = await as(app, w.owner).get(path(w.workspaceId));
    expect(list.body.imports).toMatchObject([{ id: done.id, status: 'done', container: 'acme/web' }]);
  });

  it('leaves unassigned a person who cannot see the project, and says so', async () => {
    const w = await world();
    const stranger = await w.person('Nia Nonmember', 'member');
    const done = await imported(w, (ready) => ({
      ...suggestedMapping(w, ready),
      people: [{ key: 'mona', userId: stranger }],
    }));
    expect(done.report).toMatchObject({ issuesCreated: 3, unassigned: 1, failed: 0 });
    expect((await issuesOf(w)).map((row) => row.assigneeId)).toEqual([null, null, null]);
  });

  it('makes nothing twice when the same repository is imported again', async () => {
    const w = await world();
    await imported(w);
    github.state.issues.push({ number: 5, title: 'A new one', labels: ['bug'] });
    github.state.comments.push({ id: 504, issue: 1, by: 'opener', body: 'Later' });

    const ready = await scanned(w);
    expect(ready.preview?.counts).toMatchObject({ issues: 4, alreadyImported: 3 });
    expect(ready.preview?.sample.filter((entry) => !entry.imported).map((entry) => entry.ref)).toEqual(['#5']);
    await call(w, `/${ready.id}/start`, suggestedMapping(w, ready));
    const again = await until(w, ready.id, 'done');

    expect(again.report).toMatchObject({
      issuesCreated: 1,
      issuesSkipped: 3,
      commentsCreated: 1,
      labelsCreated: 0,
      failed: 0,
    });
    const rows = await issuesOf(w);
    expect(rows.map((row) => row.title)).toEqual(['Login breaks', 'Part of the fix', 'Not now', 'A new one']);
    const comments = await database.db
      .select()
      .from(comment)
      .where(eq(comment.issueId, rows[0]?.id ?? ''));
    expect(comments).toHaveLength(3);
    const links = await database.db
      .select()
      .from(issueImportLink)
      .where(eq(issueImportLink.workspaceId, w.workspaceId));
    expect(links).toHaveLength(7);
  });

  it('does not make again an issue the command-line importer made', async () => {
    const w = await world();
    const existing = await createIssue(database.db, {
      projectId: w.project.id,
      creatorId: w.owner,
      title: 'Login breaks',
      description: 'Imported from GitHub #1 · https://github.com/Acme/Web/issues/1\n\nSteps',
    });
    const done = await imported(w);
    expect(done.report).toMatchObject({ issuesCreated: 2, issuesSkipped: 1, commentsCreated: 2 });
    const rows = await issuesOf(w);
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.title === 'Part of the fix')?.parentId).toBe(existing.id);
  });

  it('imports a Linear team: every page, priority, estimate, due date, relation, thread and person by email', async () => {
    const w = await world();
    await database.db.execute(sql`update "user" set email = 'mona@example.test' where id = ${w.member}`);
    try {
      const ready = await scanned(w, 'linear');
      expect(ready.containers).toEqual([{ id: 'team-1', name: 'Engineering (ENG)', private: false }]);
      expect(ready.preview?.states.map((state) => [state.name, state.suggested])).toEqual([
        ['In Review', 'in_review'],
        ['Todo', 'todo'],
      ]);
      expect(ready.preview?.people[0]?.suggestedUserId).toBe(w.member);
      await call(w, `/${ready.id}/start`, suggestedMapping(w, ready));
      const done = await until(w, ready.id, 'done');

      expect(done.report).toMatchObject({ issuesCreated: 2, commentsCreated: 2, failed: 0 });
      const [first, second] = await issuesOf(w);
      expect(first).toMatchObject({
        title: 'Linear issue 1',
        status: 'in_review',
        priority: 'high',
        estimate: 3,
        dueDate: '2025-06-30',
        assigneeId: w.member,
      });
      expect(second?.parentId).toBe(first?.id);
      const relations = await database.db
        .select()
        .from(issueRelation)
        .where(eq(issueRelation.issueId, first?.id ?? ''));
      expect(relations).toMatchObject([{ relatedIssueId: second?.id, type: 'blocks' }]);
      const comments = await database.db
        .select()
        .from(comment)
        .where(eq(comment.issueId, first?.id ?? ''))
        .orderBy(asc(comment.createdAt), asc(comment.id));
      expect(comments[1]?.parentId).toBe(comments[0]?.id);
      expectNoToken(await dump());
      expectNoToken(logged);
    } finally {
      await database.db.execute(sql`update "user" set email = ${`${w.member}@example.test`} where id = ${w.member}`);
    }
  });

  it('refuses a token the source refuses, keeping and logging nothing of it', async () => {
    const w = await world();
    const bad = 'github_pat_WRONG_1234567890';
    const response = await as(app, w.owner).post(path(w.workspaceId), { source: 'github', token: bad });
    expect(response.status).toBe(400);
    expect(response.body.message).toBe('GitHub did not accept the token');
    expect(response.text).not.toContain(bad);
    expect(logged).not.toContain(bad);
    expect(await database.db.select().from(issueImport).where(eq(issueImport.workspaceId, w.workspaceId))).toEqual([]);

    // A body the schema refuses is not echoed either.
    const spaced = await as(app, w.owner).post(path(w.workspaceId), { source: 'github', token: `${bad} with space` });
    expect(spaced.status).toBe(400);
    expect(spaced.text).not.toContain(bad);
  });

  it('ends as failed, without the token, when the source stops accepting it', async () => {
    const w = await world();
    const made = await create(w);
    github.state.token = 'revoked-meanwhile-000000';
    await call(w, `/${made.id}/scan`, { containerId: 'acme/web' });
    const failed = await until(w, made.id, 'failed');
    expect(failed).toMatchObject({ error: 'token_rejected', containers: [] });
    expect((await stored(made.id))?.tokenEncrypted).toBeNull();
    expectNoToken(logged);
  });

  it('is for owners, and is continued only by who started it', async () => {
    const w = await world();
    const made = await create(w);
    const other = await w.person('Otto Other', 'owner');
    const body = { source: 'github', token: GITHUB_TOKEN };

    for (const [userId, status] of [
      [w.member, 403],
      [w.outsider, 404],
      [null, 401],
    ] as const) {
      const client = as(app, userId);
      expect((await client.get(path(w.workspaceId))).status).toBe(status);
      expect((await client.post(path(w.workspaceId), body)).status).toBe(status);
      expect((await client.get(path(w.workspaceId, `/${made.id}`))).status).toBe(status);
      expect((await client.post(path(w.workspaceId, `/${made.id}/cancel`))).status).toBe(status);
    }

    // Another owner sees that it is there, without the repositories, and may only cancel it.
    expect(await call(w, `/${made.id}`, undefined, other)).toMatchObject({ mine: false, containers: [] });
    const scan = await as(app, other).post(path(w.workspaceId, `/${made.id}/scan`), { containerId: 'acme/web' });
    expect(scan.status).toBe(403);
    expect(await call(w, `/${made.id}/cancel`, {}, other)).toMatchObject({ status: 'canceled' });
    expect((await stored(made.id))?.tokenEncrypted).toBeNull();

    // An owner of another workspace does not reach it through their own.
    const elsewhere = await world();
    const foreign = await as(app, elsewhere.owner).get(path(elsewhere.workspaceId, `/${made.id}`));
    expect(foreign.status).toBe(404);
  });

  it('shows the preview only to who started the import', async () => {
    const w = await world();
    const other = await w.person('Second Owner', 'owner');
    const { id } = await create(w);
    await call(w, `/${id}/scan`, { containerId: 'acme/web' });
    expect((await until(w, id, 'ready')).preview).not.toBeNull();

    expect(await call(w, `/${id}`, undefined, other)).toMatchObject({ mine: false, preview: null, containers: [] });
  });

  it('stops an import of a person who stops being an owner while it runs', async () => {
    const w = await world();
    const { id } = await create(w);
    await call(w, `/${id}/scan`, { containerId: 'acme/web' });
    await until(w, id, 'ready');
    let release = () => {};
    github.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const before = github.state.requests;
    await call(w, `/${id}/start`, { projectId: w.project.id, statuses: [], labels: [], people: [] });
    // The job has passed its first check and waits for the source.
    await vi.waitFor(() => expect(github.state.requests).toBeGreaterThan(before), { timeout: 20_000 });
    await database.db
      .update(workspaceMember)
      .set({ role: 'member' })
      .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
    release();

    await vi.waitFor(
      async () => {
        const [row] = await database.db.select().from(issueImport).where(eq(issueImport.id, id));
        expect(row).toMatchObject({ status: 'failed', errorCode: 'not_allowed', tokenEncrypted: null });
      },
      { timeout: 20_000, interval: 100 },
    );
    expect(await database.db.select().from(issueImportLink).where(eq(issueImportLink.importId, id))).toEqual([]);
  });

  it('stops a canceled import and keeps what it made', async () => {
    const w = await world();
    const ready = await scanned(w);
    let release = () => {};
    github.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await call(w, `/${ready.id}/start`, suggestedMapping(w, ready));
    // Only one import of a workspace runs at a time.
    const second = await create(w);
    const busy = await as(app, w.owner).post(path(w.workspaceId, `/${second.id}/scan`), { containerId: 'acme/web' });
    expect(busy.status).toBe(409);

    const before = github.state.requests;
    expect(await call(w, `/${ready.id}/cancel`, {})).toMatchObject({ status: 'canceled' });
    release();
    await vi.waitFor(() => expect(github.state.requests).toBeGreaterThanOrEqual(before));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await issuesOf(w)).toHaveLength(0);
    expect(await stored(ready.id)).toMatchObject({ status: 'canceled', tokenEncrypted: null, report: null });
  });

  it('takes back a token that waited too long', async () => {
    const w = await world();
    const ready = await scanned(w);
    await database.db
      .update(issueImport)
      .set({ tokenExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(issueImport.id, ready.id));
    const late = await as(app, w.owner).post(path(w.workspaceId, `/${ready.id}/start`), suggestedMapping(w, ready));
    expect(late.status).toBe(409);
    expect((await cleanUp(database.db)).expiredImports).toBe(1);
    expect(await call(w, `/${ready.id}`)).toMatchObject({ status: 'failed', error: 'expired' });
    expect((await stored(ready.id))?.tokenEncrypted).toBeNull();
  });

  it('refuses a mapping that names something of another place', async () => {
    const w = await world();
    const elsewhere = await world();
    const foreignLabel = await createLabel(database.db, { workspaceId: elsewhere.workspaceId });
    const [status] = await database.db
      .insert(teamStatus)
      .values({ workspaceId: elsewhere.workspaceId, teamId: elsewhere.team.id, category: 'todo', name: 'Theirs' })
      .returning();
    const ready = await scanned(w);
    const mapping = suggestedMapping(w, ready);
    const refused = async (body: StartDataImport) =>
      (await as(app, w.owner).post(path(w.workspaceId, `/${ready.id}/start`), body)).status;

    expect(await refused({ ...mapping, projectId: elsewhere.project.id })).toBe(404);
    expect(await refused({ ...mapping, labels: [{ key: 'bug', action: 'map', labelId: foreignLabel.id }] })).toBe(400);
    expect(await refused({ ...mapping, people: [{ key: 'mona', userId: elsewhere.owner }] })).toBe(400);
    expect(await refused({ ...mapping, statuses: [{ key: 'open', status: 'todo', statusId: status?.id }] })).toBe(400);
    expect((await stored(ready.id))?.status).toBe('ready');
  });

  it('does not run for a person who is not an owner any more', async () => {
    const w = await world();
    const made = await create(w);
    const second = await w.person('Sam Second', 'owner');
    let release = () => {};
    github.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await call(w, `/${made.id}/scan`, { containerId: 'acme/web' });
    release();
    await until(w, made.id, 'ready');
    await database.db
      .update(workspaceMember)
      .set({ role: 'member' })
      .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, w.owner)));
    const start = await as(app, w.owner).post(
      path(w.workspaceId, `/${made.id}/start`),
      suggestedMapping(w, await call(w, `/${made.id}`, undefined, second)),
    );
    expect(start.status).toBe(403);
  });
});
