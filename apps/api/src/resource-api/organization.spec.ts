import type { INestApplication } from '@nestjs/common';
import type { WorkspaceRole } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { issueLabel, label, rateLimitCounter, teamMember } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, createWorkspace, createWorkspaceMember } from '../test/factories.js';

// Projects, teams, their members, moves and label removal through the API: what each role may do is what it may do in
// the web app (docs/architecture/permissions.md). The leak suite has the people who are not in the workspace.

describe.runIf(hasTestDatabase)('the resource API: projects, teams and members', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  const people = {} as Record<WorkspaceRole, string>;
  const secrets = {} as Record<WorkspaceRole, string>;

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const tokens = app.get(ApiTokenService);
    for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
      people[role] = (await createUser(db)).id;
      await createWorkspaceMember(db, { workspaceId, userId: people[role], role });
      const input = { name: role, scope: 'read_write' as const, expiresInDays: 30 };
      secrets[role] = (await tokens.create(people[role], input)).secret;
    }
  });
  afterAll(() => app?.close());

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  interface Options {
    readonly as?: WorkspaceRole;
    readonly body?: object;
    readonly status?: number;
    readonly key?: string;
  }

  /** One call with a role's token; fails the test, with the answer, when the status is another. */
  async function call(method: Method, path: string, { as = 'owner', body, status = 200, key }: Options = {}) {
    // The write limit (60 a minute) is not what these tests are about.
    await database.db.delete(rateLimitCounter);
    let sent = request(app.getHttpServer())[method](`/api${path}`).set('Authorization', `Bearer ${secrets[as]}`);
    if (key) sent = sent.set('Idempotency-Key', key);
    const answer = await (body ? sent.send(body) : sent);
    expect(answer.status, `${as} ${method.toUpperCase()} ${path}: ${answer.text?.slice(0, 600)}`).toBe(status);
    return answer;
  }

  const ws = () => `/workspaces/${workspaceId}`;
  let prefixes = 0;
  const prefix = () => {
    const n = prefixes++;
    return `T${String.fromCharCode(65 + Math.floor(n / 26))}${String.fromCharCode(65 + (n % 26))}`;
  };
  const newTeam = async (body: object = {}, as: WorkspaceRole = 'owner') => {
    const team = { name: `Team ${prefixes}`, prefix: prefix(), ...body };
    return (await call('post', `${ws()}/teams`, { as, body: team, status: 201 })).body;
  };
  const newProject = async (teamId: string, body: object = {}, as: WorkspaceRole = 'owner') => {
    const project = { team_id: teamId, name: 'Project', prefix: prefix(), ...body };
    return (await call('post', `${ws()}/projects`, { as, body: project, status: 201 })).body;
  };
  const newIssue = async (projectId: string, body: object = {}) => {
    const issue = { project_id: projectId, title: 'An issue', ...body };
    return (await call('post', `${ws()}/issues`, { body: issue, status: 201 })).body;
  };
  const members = async (path: string, as: WorkspaceRole = 'owner') => {
    const { items } = (await call('get', path, { as })).body;
    return (items as { user_id: string }[]).map((item) => item.user_id).sort();
  };

  it('makes a team with its Triage project and a project in it, once per idempotency key', async () => {
    const body = { name: 'Lurt', prefix: 'LUT' };
    const first = await call('post', `${ws()}/teams`, { body, status: 201, key: 'team-1' });
    expect(first.body).toMatchObject({ name: 'Lurt', access: 'private', parent_id: null });
    const again = await call('post', `${ws()}/teams`, { body, status: 201, key: 'team-1' });
    expect(again.body.id).toBe(first.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    await call('post', `${ws()}/teams`, { body: { ...body, name: 'Other' }, status: 422, key: 'team-1' });

    const project = { team_id: first.body.id, name: 'Lurt Native', prefix: 'LUN' };
    const made = await call('post', `${ws()}/projects`, { body: project, status: 201, key: 'project-1' });
    expect(made.body).toMatchObject({ name: 'Lurt Native', prefix: 'LUN', access: 'public', archived_at: null });
    const replayed = await call('post', `${ws()}/projects`, { body: project, status: 201, key: 'project-1' });
    expect(replayed.body.id).toBe(made.body.id);
    await call('post', `${ws()}/projects`, { body: { ...project, name: 'Again' }, status: 409 });
    await call('post', `${ws()}/projects`, { body: { ...project, prefix: 'x' }, status: 400 });
    const open = { ...project, prefix: prefix(), member_ids: [people.member] };
    await call('post', `${ws()}/projects`, { body: open, status: 400 });

    const renamed = await call('patch', `${ws()}/teams/${first.body.id}`, { body: { name: 'Lurt team' } });
    expect(renamed.body.name).toBe('Lurt team');
  });

  it('leaves making, renaming and archiving to owners and admins', async () => {
    const team = await newTeam({ access: 'public' });
    const project = await newProject(team.id);
    for (const as of ['member', 'guest'] as const) {
      await call('post', `${ws()}/teams`, { as, body: { name: 'Mine', prefix: prefix() }, status: 403 });
      // A guest does not see a public team they were not added to.
      const status = as === 'guest' ? 404 : 403;
      const body = { team_id: team.id, name: 'Mine', prefix: prefix() };
      await call('post', `${ws()}/projects`, { as, body, status });
      await call('put', `/projects/${project.id}/archive`, { as, status });
      await call('patch', `${ws()}/teams/${team.id}`, { as, body: { name: 'Mine' }, status });
    }
    // A member edits the overview but renames nothing, and a refused rename changes none of it.
    const patch = { as: 'member' as const, body: { name: 'Mine', description: 'Mine' }, status: 403 };
    await call('patch', `/projects/${project.id}`, patch);
    expect((await call('get', `/projects/${project.id}`)).body).toMatchObject({ name: 'Project', description: '' });
    const renamed = await call('patch', `/projects/${project.id}`, {
      as: 'admin',
      body: { name: 'Renamed', description: 'Text' },
    });
    expect(renamed.body).toMatchObject({ name: 'Renamed', description: 'Text' });

    const archived = await call('put', `/projects/${project.id}/archive`, { as: 'admin' });
    expect(archived.body.archived_at).not.toBeNull();
    const issue = { project_id: project.id, title: 'Late' };
    await call('post', `${ws()}/issues`, { body: issue, status: 409 });
    expect((await call('delete', `/projects/${project.id}/archive`)).body.archived_at).toBeNull();
    await call('put', `/projects/${team.default_project_id}/archive`, { status: 409 });
  });

  it('keeps an admin out of a private team, and names no hidden owner of a prefix', async () => {
    const hidden = await newTeam({ name: 'Hidden team', prefix: 'HID' });
    const body = { team_id: hidden.id, name: 'In it', prefix: prefix() };
    await call('post', `${ws()}/projects`, { as: 'admin', body, status: 404 });
    await call('get', `${ws()}/teams/${hidden.id}/members`, { as: 'admin', status: 404 });
    await call('put', `${ws()}/teams/${hidden.id}/members/${people.admin}`, { as: 'admin', status: 404 });
    await call('get', `/projects/${hidden.default_project_id}/members`, { as: 'admin', status: 404 });
    const taken = await call('post', `${ws()}/teams`, {
      as: 'admin',
      body: { name: 'Clash', prefix: 'HID' },
      status: 409,
    });
    expect(taken.text).not.toContain('Hidden team');

    // What an admin makes, they can still see.
    const own = await newTeam({}, 'admin');
    expect(await members(`${ws()}/teams/${own.id}/members`, 'admin')).toEqual([people.admin]);
    const private_ = await newProject(own.id, { access: 'private' }, 'admin');
    expect(await members(`/projects/${private_.id}/members`, 'admin')).toEqual([people.admin]);
  });

  it('adds people to teams and private projects, and unassigns who is taken out', async () => {
    const team = await newTeam();
    const project = await newProject(team.id, { access: 'private' });
    const teamMembers = `${ws()}/teams/${team.id}/members`;
    const projectMembers = `/projects/${project.id}/members`;

    // A private project's members are members of its team.
    await call('put', `${projectMembers}/${people.member}`, { status: 409 });
    await call('get', `/projects/${project.id}`, { as: 'member', status: 404 });
    const joined = await call('put', `${teamMembers}/${people.member}`);
    expect(joined.body).toMatchObject({ team_id: team.id, user_id: people.member });
    expect((await call('put', `${teamMembers}/${people.member}`)).body.id).toBe(joined.body.id);
    await call('put', `${projectMembers}/${people.member}`);
    await call('get', `/projects/${project.id}`, { as: 'member' });
    expect(await members(projectMembers, 'member')).toEqual([people.member]);
    await call('put', `${teamMembers}/${people.guest}`, { as: 'member', status: 403 });
    await call('delete', `${projectMembers}/${people.member}`, { as: 'member', status: 403 });

    const issue = await newIssue(project.id, { assignee_id: people.member });
    expect((await call('delete', `${projectMembers}/${people.member}`)).body).toEqual({ id: people.member });
    expect((await call('get', `/issues/${issue.key}`)).body.assignee).toBeNull();
    await call('get', `/issues/${issue.key}`, { as: 'member', status: 404 });
    // Taking out someone who is not in changes nothing.
    await call('delete', `${projectMembers}/${people.member}`);
    await call('delete', `${teamMembers}/${people.member}`);
    expect(await members(teamMembers)).toEqual([]);
  });

  it('adds to the parent of a sub-team, and replays an admin’s own leaving', async () => {
    const parent = await newTeam({ access: 'public' });
    const child = await newTeam({ parent_id: parent.id }, 'admin');
    await call('put', `${ws()}/teams/${child.id}/members/${people.member}`);
    expect(await members(`${ws()}/teams/${parent.id}/members`)).toContain(people.member);

    // Once out of the private team, the admin no longer sees it: the retry is answered from what is stored.
    const leave = `${ws()}/teams/${child.id}/members/${people.admin}`;
    await call('delete', leave, { as: 'admin', key: 'leave-1' });
    const again = await call('delete', leave, { as: 'admin', key: 'leave-1' });
    expect(again.headers['idempotent-replayed']).toBe('true');
    await call('get', `${ws()}/teams/${child.id}`, { as: 'admin', status: 404 });
    const left = await database.db.select().from(teamMember).where(eq(teamMember.teamId, child.id));
    expect(left.map((row) => row.userId)).toEqual([people.member]);
  });

  it('moves an issue to another project, and only to one the person sees', async () => {
    const team = await newTeam({ access: 'public' });
    const from = await newProject(team.id);
    const to = await newProject(team.id);
    const hidden = await newProject(team.id, { access: 'private' });
    const issue = await newIssue(from.id);

    const path = `/issues/${issue.key}/move`;
    await call('post', path, { as: 'member', body: { project_id: hidden.id }, status: 404 });
    const moved = await call('post', path, { as: 'member', body: { project_id: to.id }, key: 'move-1' });
    expect(moved.body.project.id).toBe(to.id);
    expect(moved.body.key).toBe(`${to.prefix}-1`);
    // The old key still finds it, so a retry with it does too.
    const again = await call('post', path, { as: 'member', body: { project_id: to.id }, key: 'move-1' });
    expect(again.body.key).toBe(moved.body.key);
    expect((await call('get', `/issues/${issue.key}`)).body.id).toBe(issue.id);
    await call('post', path, { body: { project_id: hidden.id } });
    await call('get', `/issues/${moved.body.key}`, { as: 'member', status: 404 });
    await call('post', path, { as: 'member', body: { project_id: from.id }, status: 404 });
  });

  it('deletes and merges labels, for owners and admins', async () => {
    const team = await newTeam({ access: 'public' });
    const project = await newProject(team.id);
    const make = async (name: string) =>
      (await call('post', `${ws()}/labels`, { as: 'member', body: { name, color: 'red' }, status: 201 })).body;
    const [bug, defect, stale] = [await make('Bug'), await make('Defect'), await make('Stale')];
    const issue = await newIssue(project.id, { label_ids: [defect.id] });

    await call('delete', `/labels/${stale.id}`, { as: 'member', status: 403 });
    await call('post', `/labels/${defect.id}/merge`, { as: 'member', body: { into_label_id: bug.id }, status: 403 });
    const merge = { as: 'admin' as const, body: { into_label_id: bug.id }, key: 'merge-1' };
    expect((await call('post', `/labels/${defect.id}/merge`, merge)).body).toMatchObject({ id: bug.id, name: 'Bug' });
    expect((await call('post', `/labels/${defect.id}/merge`, merge)).headers['idempotent-replayed']).toBe('true');
    const links = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, issue.id));
    expect(links.map((link) => link.labelId)).toEqual([bug.id]);
    await call('post', `/labels/${bug.id}/merge`, { body: { into_label_id: bug.id }, status: 409 });

    const gone = await call('delete', `/labels/${stale.id}`, { as: 'admin', key: 'label-1' });
    expect(gone.body).toEqual({ id: stale.id, deleted: true });
    expect((await call('delete', `/labels/${stale.id}`, { as: 'admin', key: 'label-1' })).body).toEqual(gone.body);
    const left = await database.db.select().from(label).where(eq(label.workspaceId, workspaceId));
    expect(left.map((row) => row.name)).toEqual(['Bug']);
  });
});
