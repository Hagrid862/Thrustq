import type { INestApplication } from '@nestjs/common';
import { normalizeIssueFilter } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { change, rateLimitCounter } from '../database/schema.js';
import { startApp, uuid7 } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createIssueGitLink,
  createNotification,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

// The resource API (#713) as an agent uses it: a `read_write` token of the workspace's owner goes through every route
// once. Who is refused is in the leak suite (`leak-suite/resource-api-paths.spec.ts`); here the answers are the point.

const EMOJI = '%F0%9F%91%8D';

describe.runIf(hasTestDatabase)('the resource API', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let secret: string;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let teamId: string;
  let projectId: string;

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    userId = (await createUser(db)).id;
    await createWorkspaceMember(db, { workspaceId, userId, role: 'owner' });
    memberId = (await createWorkspaceMember(db, { workspaceId })).userId;
    teamId = (await createTeam(db, { workspaceId, name: 'Core' })).id;
    await createTeamMember(db, { teamId, userId: memberId });
    projectId = (await createProject(db, { teamId, name: 'Web', prefix: 'WEB' })).id;
    const tokens = app.get(ApiTokenService);
    secret = (await tokens.create(userId, { name: 'agent', scope: 'read_write', expiresInDays: 30 })).secret;
  });
  afterAll(() => app?.close());

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

  /** One call with the token; fails the test, with the answer, when the status is another. */
  async function call(method: Method, path: string, body?: object, status = 200, key?: string) {
    // The write limit (60 a minute) is not what these tests are about.
    await database.db.delete(rateLimitCounter);
    let sent = request(app.getHttpServer())[method](`/api${path}`).set('Authorization', `Bearer ${secret}`);
    if (key) sent = sent.set('Idempotency-Key', key);
    const answer = await (body ? sent.send(body) : sent);
    expect(answer.status, `${method.toUpperCase()} ${path}: ${answer.text?.slice(0, 600)}`).toBe(status);
    return answer;
  }
  const get = async (path: string) => (await call('get', path)).body;
  const post = async (path: string, body: object = {}) => (await call('post', path, body, 201)).body;
  const patch = async (path: string, body: object) => (await call('patch', path, body)).body;
  const put = async (path: string, body?: object) => (await call('put', path, body)).body;
  const del = async (path: string) => (await call('delete', path)).body;
  const ids = (items: { id: string }[]) => items.map((item) => item.id);
  const ws = () => `/workspaces/${workspaceId}`;
  const newIssue = (body: object = {}) => post(`${ws()}/issues`, { project_id: projectId, title: 'An issue', ...body });

  it('edits a project’s overview, its milestones, and posts updates with comments and reactions', async () => {
    const project = await patch(`/projects/${projectId}`, { description: 'What it is', status: 'in_progress' });
    expect(project).toMatchObject({ id: projectId, description: 'What it is', status: 'in_progress' });
    expect(await get(`/projects/${projectId}`)).toMatchObject({ lead_id: null });
    expect(await patch(`/projects/${projectId}`, { lead_id: memberId })).toMatchObject({ lead_id: memberId });

    const milestone = await post(`/projects/${projectId}/milestones`, { name: 'Beta', target_date: '2030-01-01' });
    expect(ids((await get(`/projects/${projectId}/milestones`)).items)).toEqual([milestone.id]);
    expect(await patch(`/milestones/${milestone.id}`, { name: 'Beta 2' })).toMatchObject({ name: 'Beta 2' });
    const issue = await newIssue({ milestone_id: milestone.id });
    expect(issue.milestone_id).toBe(milestone.id);
    expect((await get(`/issues/${issue.key}`)).milestone_id).toBe(milestone.id);
    expect((await patch(`/issues/${issue.key}`, { milestone_id: null })).milestone_id).toBeNull();
    expect(await del(`/milestones/${milestone.id}`)).toEqual({ id: milestone.id, deleted: true });

    const update = await post(`/projects/${projectId}/updates`, { health: 'on_track', body: 'Going well' });
    expect(await patch(`/project-updates/${update.id}`, { health: 'at_risk' })).toMatchObject({
      health: 'at_risk',
      body: 'Going well',
    });
    expect(ids((await get(`/projects/${projectId}/updates?limit=10`)).items)).toEqual([update.id]);
    const comment = await post(`/project-updates/${update.id}/comments`, { body: 'Why?' });
    expect(await patch(`/project-update-comments/${comment.id}`, { body: 'Why so?' })).toMatchObject({
      body: 'Why so?',
    });
    expect(ids((await get(`/project-updates/${update.id}/comments`)).items)).toEqual([comment.id]);
    await put(`/project-updates/${update.id}/reactions/${EMOJI}`);
    await put(`/project-updates/${update.id}/reactions/${EMOJI}?comment_id=${comment.id}`);
    expect((await get(`/project-updates/${update.id}/reactions`)).items).toHaveLength(2);
    await del(`/project-updates/${update.id}/reactions/${EMOJI}`);
    expect((await get(`/project-updates/${update.id}/reactions`)).items).toHaveLength(1);
    await del(`/project-update-comments/${comment.id}`);
    await del(`/project-updates/${update.id}`);
    expect((await get(`/projects/${projectId}/updates`)).items).toEqual([]);
  });

  it('makes initiatives, links projects and posts updates, once per idempotency key', async () => {
    const path = `${ws()}/initiatives`;
    const first = await call('post', path, { name: 'Grow' }, 201, 'initiative-1');
    const again = await call('post', path, { name: 'Grow' }, 201, 'initiative-1');
    expect(again.body.id).toBe(first.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    await call('post', path, { name: 'Another' }, 422, 'initiative-1');
    expect(ids((await get(path)).items)).toEqual([first.body.id]);

    const id = first.body.id as string;
    expect(await patch(`/initiatives/${id}`, { status: 'active' })).toMatchObject({ status: 'active' });
    expect((await put(`/initiatives/${id}/projects/${projectId}`)).project_ids).toEqual([projectId]);
    expect((await get(`/initiatives/${id}`)).project_ids).toEqual([projectId]);
    const update = await post(`/initiatives/${id}/updates`, { health: 'on_track', body: 'Started' });
    expect(await patch(`/initiative-updates/${update.id}`, { body: 'Begun' })).toMatchObject({ body: 'Begun' });
    expect(ids((await get(`/initiatives/${id}/updates`)).items)).toEqual([update.id]);
    await del(`/initiative-updates/${update.id}`);
    expect((await del(`/initiatives/${id}/projects/${projectId}`)).project_ids).toEqual([]);
    const gone = await call('delete', `/initiatives/${id}`, undefined, 200, 'initiative-2');
    const replayed = await call('delete', `/initiatives/${id}`, undefined, 200, 'initiative-2');
    expect(replayed.body).toEqual(gone.body);
    await call('get', `/initiatives/${id}`, undefined, 404);
  });

  it('writes documents, comments on them, moves, deletes and restores them', async () => {
    const document = await post(`${ws()}/documents`, { title: 'Plan', content: 'First' });
    const child = await post(`${ws()}/documents`, { title: 'Part', parent_id: document.id });
    const list = await get(`${ws()}/documents`);
    expect(ids(list.items)).toEqual([document.id, child.id]);
    expect(list.items[0]).not.toHaveProperty('content');
    expect(ids((await get(`${ws()}/documents?parent_id=${document.id}`)).items)).toEqual([child.id]);
    const { content_version: version } = await get(`/documents/${document.id}`);
    const edited = await patch(`/documents/${document.id}`, { content: 'Second', content_version: version });
    expect(edited.content).toBe('Second');
    await call('patch', `/documents/${document.id}`, { content: 'Third', content_version: version }, 409);
    expect((await put(`/documents/${child.id}/location`, { team_id: teamId })).team_id).toBe(teamId);

    await put(`/documents/${document.id}/reactions/${EMOJI}`);
    await del(`/documents/${document.id}/reactions/${EMOJI}`);
    const note = await post(`/documents/${document.id}/comments`, { body: 'Look' });
    const reply = await post(`/documents/${document.id}/comments`, { body: 'Seen', parent_id: note.id });
    expect(await patch(`/document-comments/${note.id}`, { body: 'Look again' })).toMatchObject({ body: 'Look again' });
    expect((await put(`/document-comments/${note.id}/resolution`)).resolved_at).not.toBeNull();
    expect((await del(`/document-comments/${note.id}/resolution`)).resolved_at).toBeNull();
    await put(`/document-comments/${note.id}/reactions/${EMOJI}`);
    await del(`/document-comments/${note.id}/reactions/${EMOJI}`);
    expect(ids((await get(`/documents/${document.id}/comments`)).items)).toEqual([note.id, reply.id]);
    await del(`/document-comments/${reply.id}`);

    const { versions } = await get(`/documents/${document.id}/versions`);
    expect(versions.length).toBeGreaterThan(0);
    await get(`/documents/${document.id}/versions/${versions[0].id}`);

    expect(await del(`/documents/${document.id}`)).toEqual({ id: document.id, deleted: true });
    await call('get', `/documents/${document.id}`, undefined, 404);
    expect((await get(`${ws()}/documents/trash`)).items.map((each: { id: string }) => each.id)).toContain(document.id);
    const restored = (await call('post', `/documents/${document.id}/restore`)).body;
    expect(restored).toMatchObject({ id: document.id, content: 'Second' });
  });

  it('changes a team’s settings, statuses, cycles and labels', async () => {
    const path = `${ws()}/teams/${teamId}`;
    const team = await patch(`${path}/settings`, {
      estimate_scale: 'fibonacci',
      triage_enabled: true,
      sla_urgent_hours: 24,
      cycles_enabled: true,
      cycle_length_weeks: 2,
      cycle_start_weekday: 1,
      auto_close_months: 3,
    });
    expect(team).toMatchObject({
      estimate_scale: 'fibonacci',
      triage_enabled: true,
      sla_urgent_hours: 24,
      cycles_enabled: true,
      auto_close_months: 3,
    });
    // What the body leaves out stays.
    expect(await patch(`${path}/settings`, { cycle_cooldown_weeks: 1 })).toMatchObject({
      cycle_cooldown_weeks: 1,
      cycle_length_weeks: 2,
      sla_urgent_hours: 24,
    });
    expect(await get(path)).toMatchObject({ id: teamId, triage_enabled: true });

    const { statuses } = await get(`${ws()}/statuses`);
    expect(statuses.length).toBeGreaterThan(0);
    const { cycles } = await get(`${ws()}/cycles?team_id=${teamId}`);
    expect(cycles.length).toBeGreaterThan(0);
    const running = cycles.find((each: { current: boolean }) => each.current) ?? cycles.at(-1);
    expect(await patch(`/cycles/${running.id}`, { name: 'Now', description: 'Focus' })).toMatchObject({
      name: 'Now',
      description: 'Focus',
    });
    expect((await get(`/cycles/${running.id}`)).description).toBe('Focus');
    // A cycle can't be ended on its first day, which the running one has on the weekday the cycles start on.
    const endable = running.current && running.starts_on < new Date().toISOString().slice(0, 10);
    await call('post', `/cycles/${running.id}/end`, {}, endable ? 200 : 409);

    const group = await post(`${ws()}/labels`, { name: 'Area', color: 'blue', is_group: true });
    const label = await post(`${ws()}/labels`, { name: 'Web', color: 'red', parent_id: group.id });
    expect(await patch(`/labels/${label.id}`, { description: 'The web app' })).toMatchObject({
      description: 'The web app',
      parent_id: group.id,
    });
  });

  it('renames, reorders and deletes a team’s statuses', async () => {
    const path = `${ws()}/teams/${teamId}`;
    const listed = (await get(`${ws()}/statuses`)).team_statuses as {
      id: string;
      team_id: string;
      category: string;
      name: string;
    }[];
    const todo = listed.filter((status) => status.team_id === teamId && status.category === 'todo');
    expect(todo.length).toBeGreaterThan(0);
    const first = todo[0] as { id: string };
    expect(await patch(`${path}/statuses/${first.id}`, { name: 'Ready' })).toMatchObject({ name: 'Ready' });
    const ordered = await put(`${path}/statuses/order`, { category: 'todo', ids: todo.map((status) => status.id) });
    expect(ids(ordered.statuses)).toContain(first.id);
    // The last status of a category stays.
    await call('delete', `${path}/statuses/${first.id}`, undefined, todo.length === 1 ? 409 : 200);
  });

  it('unshares a view before its other changes, and shares it after them', async () => {
    const noFilters = { version: 2, match: 'all', conditions: [] };
    const view = await post(`${ws()}/views`, { name: 'Mine', scope: 'team', team_id: teamId, filters: noFilters });
    /** What the request wrote for the view, in order: the team's copy or the creator's own. */
    const written = async (request: () => Promise<unknown>) => {
      const rows = () => database.db.select().from(change).where(eq(change.entityId, view.id)).orderBy(asc(change.seq));
      const before = (await rows()).length;
      await request();
      return (await rows()).slice(before).map((row) => [row.op, row.teamId === null ? 'own' : 'team']);
    };

    expect(await written(() => patch(`/views/${view.id}`, { name: 'Ours', shared_with_team_id: teamId }))).toEqual([
      ['upsert', 'own'],
      ['upsert', 'team'],
    ]);
    expect(await written(() => patch(`/views/${view.id}`, { name: 'Draft', shared_with_team_id: null }))).toEqual([
      ['delete', 'team'],
      ['upsert', 'own'],
      ['upsert', 'own'],
    ]);
    await del(`/views/${view.id}`);
  });

  it('keeps templates and saved views, and lists the issues of a view', async () => {
    const template = await post(`${ws()}/templates`, {
      name: 'Bug',
      team_id: teamId,
      description: 'Steps',
      priority: 'high',
      repeat: null,
    });
    expect(ids((await get(`${ws()}/templates?team_id=${teamId}`)).items)).toEqual([template.id]);
    expect(await patch(`/templates/${template.id}`, { title: 'Broken' })).toMatchObject({
      title: 'Broken',
      description: 'Steps',
      priority: 'high',
    });
    expect(await get(`/templates/${template.id}`)).toMatchObject({ name: 'Bug' });
    // A category alone replaces the team status the template had.
    const statuses = (await get(`${ws()}/statuses`)).team_statuses as {
      id: string;
      team_id: string;
      category: string;
    }[];
    const done = statuses.find((status) => status.team_id === teamId && status.category === 'done') as { id: string };
    expect(await patch(`/templates/${template.id}`, { status_id: done.id })).toMatchObject({
      status: 'done',
      status_id: done.id,
    });
    expect(await patch(`/templates/${template.id}`, { name: 'Defect' })).toMatchObject({ status_id: done.id });
    const changed = await patch(`/templates/${template.id}`, { status: 'todo' });
    expect(changed.status).toBe('todo');
    expect(changed.status_id ?? null).toBeNull();
    await del(`/templates/${template.id}`);

    const urgent = await newIssue({ priority: 'urgent' });
    const filters = {
      version: 2,
      match: 'all',
      conditions: [{ field: 'priority', op: 'is_any_of', values: ['urgent'] }],
    };
    const view = await post(`${ws()}/views`, { name: 'Urgent', scope: 'team', team_id: teamId, filters });
    expect(ids((await get(`${ws()}/views`)).items)).toEqual([view.id]);
    expect(ids((await get(`${ws()}/issues?view_id=${view.id}`)).items)).toEqual([urgent.id]);
    // The query's own filters narrow the view further.
    expect((await get(`${ws()}/issues?view_id=${view.id}&priority=low`)).items).toEqual([]);
    const content = normalizeIssueFilter({
      match: 'all',
      conditions: [{ field: 'content', op: 'is_any_of', values: ['nowhere'] }],
    });
    expect(await patch(`/views/${view.id}`, { name: 'Text', filters: content })).toMatchObject({ name: 'Text' });
    expect((await get(`${ws()}/issues?view_id=${view.id}`)).items).toEqual([]);
    expect(await patch(`/views/${view.id}`, { shared_with_team_id: teamId })).toMatchObject({
      shared_with_team_id: teamId,
    });
    await del(`/views/${view.id}`);
    await call('get', `${ws()}/issues?view_id=${view.id}`, undefined, 404);
  });

  it('keeps dashboards, changes their charts one at a time, and lets only the creator change a shared one', async () => {
    const board = await post(`${ws()}/dashboards`, { name: 'Bugs' });
    expect(board).toMatchObject({ name: 'Bugs', charts: [], shared_with_team_id: null });
    const path = `/dashboards/${board.id}`;
    expect(await patch(path, { add_chart: 'slice=priority' })).toMatchObject({ charts: ['slice=priority'] });
    // A removal goes first, so one request swaps a chart.
    expect(await patch(path, { remove_chart: 'slice=priority', add_chart: 'slice=team' })).toMatchObject({
      charts: ['slice=team'],
    });
    expect(await patch(path, { name: 'Open bugs', shared_with_team_id: teamId })).toMatchObject({
      name: 'Open bugs',
      shared_with_team_id: teamId,
    });
    expect(ids((await get(`${ws()}/dashboards`)).items)).toEqual([board.id]);

    const creator = secret;
    const other = { name: 'teammate', scope: 'read_write' as const, expiresInDays: 30 };
    secret = (await app.get(ApiTokenService).create(memberId, other)).secret;
    expect(await get(path)).toMatchObject({ name: 'Open bugs' });
    await call('patch', path, { name: 'Mine' }, 403);
    await call('delete', path, undefined, 403);
    secret = creator;

    expect(await del(path)).toEqual({ id: board.id, deleted: true });
    await call('get', path, undefined, 404);
  });

  it('duplicates, archives, deletes and restores issues', async () => {
    const parent = await newIssue({ title: 'Parent', description: 'Text', priority: 'high' });
    await newIssue({ title: 'Child', parent_id: parent.id });
    const path = `/issues/${parent.key}`;
    // An archived sub-issue is left behind, as by the web app.
    const shelved = await newIssue({ title: 'Shelved', parent_id: parent.id });
    await put(`/issues/${shelved.key}/archive`);
    const copy = await call('post', `${path}/duplicate`, { with_sub_issues: true }, 201, 'duplicate-1');
    expect(copy.body).toMatchObject({ title: 'Parent', description: 'Text', priority: 'high' });
    expect(copy.body.id).not.toBe(parent.id);
    expect((await get(`${ws()}/issues?parent_id=${copy.body.id}`)).items).toHaveLength(1);
    const again = await call('post', `${path}/duplicate`, { with_sub_issues: true }, 201, 'duplicate-1');
    expect(again.body.id).toBe(copy.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');

    expect((await put(`${path}/archive`)).archived_at).not.toBeNull();
    expect((await del(`${path}/archive`)).archived_at).toBeNull();
    expect((await put(`/issues/${copy.body.key}/duplicate-of`, { issue: parent.key })).status).toBe('duplicate');

    const gone = await call('delete', path, undefined, 200, 'delete-1');
    expect(gone.body).toEqual({ id: parent.id, deleted: true });
    expect((await call('delete', path, undefined, 200, 'delete-1')).body).toEqual(gone.body);
    await call('get', path, undefined, 404);
    expect(ids((await get(`${ws()}/trash`)).items)).toContain(parent.id);
    expect((await call('post', `${path}/restore`)).body.id).toBe(parent.id);
    await get(path);
  });

  it('refuses to copy a part of the sub-issues', async () => {
    const parent = await newIssue({ title: 'Big' });
    for (let n = 0; n <= 50; n++) await createIssue(database.db, { parentId: parent.id, creatorId: userId });
    await call('post', `/issues/${parent.key}/duplicate`, { with_sub_issues: true }, 409);
    await post(`/issues/${parent.key}/duplicate`);
  });

  it('edits and deletes comments, sets reminders and subscriptions, and reads git links', async () => {
    const issue = await newIssue();
    const path = `/issues/${issue.key}`;
    const comment = await post(`${path}/comments`, { body: 'Draft' });
    expect(await patch(`${path}/comments/${comment.id}`, { body: 'Final' })).toMatchObject({ body: 'Final' });
    expect(await del(`${path}/comments/${comment.id}`)).toEqual({ id: comment.id, deleted: true });

    const at = '2030-01-01T09:00:00.000Z';
    expect(await put(`${path}/reminder`, { remind_at: at })).toEqual({ issue_id: issue.id, remind_at: at });
    expect(await del(`${path}/reminder`)).toEqual({ issue_id: issue.id, remind_at: null });
    expect(await put(`${path}/subscription`)).toEqual({ issue_id: issue.id, subscribed: true });
    expect(await del(`${path}/subscription`)).toEqual({ issue_id: issue.id, subscribed: false });

    const link = await createIssueGitLink(database.db, { issueId: issue.id });
    expect(ids((await get(`${path}/git-links`)).items)).toEqual([link.id]);
    expect((await patch(path, { snoozed_until: null })).snoozed_until).toBeNull();
  });

  it('uploads, lists, downloads and deletes files', async () => {
    const issue = await newIssue();
    const sent = await request(app.getHttpServer())
      .post(`/api/issues/${issue.id}/attachments`)
      .set('Authorization', `Bearer ${secret}`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', 'notes.txt')
      .send('hello');
    expect(sent.status, sent.text).toBe(201);
    const { items } = await get(`/issues/${issue.key}/attachments`);
    expect(items).toMatchObject([{ id: sent.body.id, name: 'notes.txt', size: 5 }]);
    // A duplicate takes a file of its own, and links to it.
    await patch(`/issues/${issue.key}`, {
      description: `[notes](/api/attachments/${sent.body.id})`,
      description_version: issue.description_version,
    });
    const copy = await post(`/issues/${issue.key}/duplicate`);
    const [own] = (await get(`/issues/${copy.key}/attachments`)).items;
    expect(own.id).not.toBe(sent.body.id);
    expect(copy.description).toBe(`[notes](/api/attachments/${own.id})`);
    expect((await call('get', `/attachments/${sent.body.id}`)).headers['content-length']).toBe('5');
    await del(`/attachments/${sent.body.id}`);
    expect((await get(`/issues/${issue.key}/attachments`)).items).toEqual([]);

    const document = await post(`${ws()}/documents`, { title: 'With files' });
    expect((await get(`/documents/${document.id}/attachments`)).items).toEqual([]);
  });

  it('marks a notification read and unread, and unread brings it back from the archive', async () => {
    const issue = await newIssue();
    const note = await createNotification(database.db, {
      issueId: issue.id,
      userId,
      actorId: memberId,
      type: 'status_changed',
      data: {},
    });
    const listed = async (query = '') => (await get(`${ws()}/notifications${query}`)).items;
    const found = async (query = '') => (await listed(query)).find((item: { id: string }) => item.id === note.id);
    expect(await put(`/notifications/${note.id}/read`, { read: true })).toEqual({ id: note.id });
    expect((await found()).read_at).not.toBeNull();
    await put(`/notifications/${note.id}/read`, { read: false });
    expect((await found()).read_at).toBeNull();
    await put(`/notifications/${note.id}/archived`, { archived: true });
    expect(await found()).toBeUndefined();
    expect(await found('?archived=true')).toBeDefined();
    await put(`/notifications/${note.id}/read`, { read: false });
    expect((await found()).read_at).toBeNull();
  });

  it('snoozes and deletes a notification', async () => {
    const issue = await newIssue();
    const note = await createNotification(database.db, {
      issueId: issue.id,
      userId,
      actorId: memberId,
      type: 'status_changed',
      data: {},
    });
    const until = '2030-01-01T00:00:00.000Z';
    expect(await put(`/notifications/${note.id}/snooze`, { until })).toEqual({ id: note.id });
    await put(`/notifications/${note.id}/snooze`, { until: null });
    expect(await del(`/notifications/${note.id}`)).toEqual({ id: note.id, deleted: true });
    await call('delete', `/notifications/${note.id}`, undefined, 404);
  });

  it('takes a long text where one is written, and no more than 100 kB elsewhere', async () => {
    const long = 'é'.repeat(90_000);
    await post(`${ws()}/documents`, { title: 'Long', content: long });
    await call('post', `/projects/${uuid7()}/milestones`, { name: 'x', description: long }, 404);
    await call('patch', `/labels/${uuid7()}`, { description: 'x'.repeat(120_000) }, 400);
  });
});
