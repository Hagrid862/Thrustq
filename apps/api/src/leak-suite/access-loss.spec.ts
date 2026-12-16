import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema, currentUserSchema } from '@thrustq/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notImplementedMutations } from '../sync/handlers/index.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceMember } from '../test/factories.js';
import {
  as,
  createWorld,
  expectAbsent,
  heldOf,
  notificationNamed,
  type ProjectLabel,
  type PullAnswer,
  pull,
  push,
  startApp,
  type TrackedRow,
  uuid7,
  type World,
} from './world.js';

// "A removed member loses access immediately" (success criterion 2, #211; ADR 0002, "Access loss: the guarantee").
// A session is not revoked when its person is removed (data-model.md), so what stops them is the permission check on
// every request. Each test makes a person up to date, takes something away through the real mutation, and sends the
// requests that person's client or tab would send next, on the same session and without any wait: a pull with the
// cursor and the scopes it held, a push of what it had queued, the export and the owner endpoints.

describe.runIf(hasTestDatabase)('leak suite: losing access, at once', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());

  /** A fresh world: these tests change who may see what. */
  const fresh = () => createWorld(database.db, app);

  /** The rows in or naming one of the projects (an old ID of the project counts). */
  const secrets = (world: World, ...ids: string[]) => {
    const labels = new Map<string, ProjectLabel>([
      [world.ids.projectP, 'P'],
      [world.ids.projectS, 'S'],
      [world.ids.projectA, 'A'],
      [world.ids.projectB, 'B'],
    ]);
    const wanted = ids.map((id) => labels.get(id));
    return world.rows.filter((row) => row.workspace === 'W' && row.projects.some((label) => wanted.includes(label)));
  };

  /** Nothing of `rows` in the answer: no row of theirs, and no text of theirs anywhere. Ids may come back as deletes. */
  function expectNone(answer: PullAnswer, rows: readonly TrackedRow[], who: string) {
    const body = JSON.stringify(answer.body);
    const upserts = new Set(
      (answer.parsed?.changes ?? []).filter((change) => change.op === 'upsert').map((c) => `${c.entity} ${c.id}`),
    );
    for (const row of rows) {
      expect(upserts.has(`${row.entity} ${row.id}`), `${who}: still receives ${row.name}`).toBe(false);
      for (const needle of row.needles) expectAbsent(body, needle, `${who}: ${row.name}`);
    }
  }

  const noticeOf = (response: { status: number; body: unknown }) => {
    expect(response.status).toBe(404);
    expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
  };

  it('removed from the workspace: the next pull, push, export, invitations and impact endpoints are 404, and me has no workspace', async () => {
    const world = await fresh();
    const { workspaceId, db } = world;
    // A second owner, up to date, with changes queued.
    const second = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
    const before = await pull(app, second.userId, workspaceId, null);
    expect(before.status).toBe(200);
    expect(before.parsed?.bootstrap.projects).toContain(world.ids.projectS);

    const [removed] = await push(app, world.people.owner, workspaceId, [
      { name: 'workspace_member.remove', args: { user_id: second.userId } },
    ]);
    expect(removed).toMatchObject({ status: 'applied' });

    const who = as(app, second.userId);
    // The tab that was open: a pull with its cursor and what it held.
    noticeOf(
      await who.post('/api/sync/pull', {
        protocol_version: 1,
        workspace_id: workspaceId,
        cursor: before.parsed?.cursor,
        held: heldOf(before),
      }),
    );
    // The mutation it had queued.
    const queued = await who.post('/api/sync/push', {
      protocol_version: 1,
      workspace_id: workspaceId,
      client_id: uuid7(),
      mutations: [
        { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: world.ids.issueS, title: 'zq-late write' } },
      ],
    });
    noticeOf(queued);
    // What an owner may do besides.
    noticeOf(await who.get(`/api/workspaces/${workspaceId}/export`));
    noticeOf(await who.get('/api/invitations'));
    noticeOf(await who.post('/api/invitations', { emails: ['zq-late@example.test'] }));
    noticeOf(await who.post('/api/invitations/link', {}));
    noticeOf(await who.get(`/api/workspaces/${workspaceId}/members/${world.people.nonMember}/removal-impact`));
    noticeOf(await who.get(`/api/teams/${world.ids.teamT}/members/${world.people.teamMember}/removal-impact`));
    noticeOf(await who.post(`/api/projects/${world.ids.projectS}/access-impact`, { access: 'public' }));
    noticeOf(await who.get(`/api/projects/${world.ids.projectS}/members/${world.people.projectMember}/removal-impact`));
    const me = await who.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(currentUserSchema.parse(me.body).workspace).toBeNull();

    // And nothing was written by the late push.
    const after = await pull(app, world.people.owner, workspaceId, null);
    expect(JSON.stringify(after.body)).not.toContain('zq-late');
  });

  it('removed from the workspace, a member of the private project: pull and push are refused at once', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.projectMember;
    const before = await pull(app, member, workspaceId, null);
    expect(before.parsed?.bootstrap.projects).toContain(world.ids.projectS);
    await push(app, world.people.owner, workspaceId, [{ name: 'workspace_member.remove', args: { user_id: member } }]);

    noticeOf(
      await as(app, member).post('/api/sync/pull', {
        protocol_version: 1,
        workspace_id: workspaceId,
        cursor: before.parsed?.cursor,
        held: heldOf(before),
      }),
    );
    noticeOf(await pull(app, member, workspaceId, null));
    noticeOf(
      await as(app, member).post('/api/sync/push', {
        protocol_version: 1,
        workspace_id: workspaceId,
        client_id: uuid7(),
        mutations: [
          {
            mutation_id: uuid7(),
            name: 'comment.create',
            args: { id: uuid7(), issue_id: world.ids.issueS, body: 'zq-late comment' },
          },
        ],
      }),
    );
    expect(currentUserSchema.parse((await as(app, member).get('/api/auth/me')).body).workspace).toBeNull();
  });

  it('removed from a private project: the next pull purges it and sends nothing of it, and a queued write is not_found', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.projectMember;
    const before = await pull(app, member, workspaceId, null);
    expect(before.parsed?.bootstrap.projects).toContain(world.ids.projectS);
    const cursor = before.parsed?.cursor ?? '0';

    const [removed] = await push(app, world.people.owner, workspaceId, [
      { name: 'project_member.remove', args: { project_id: world.ids.projectS, user_id: member } },
    ]);
    expect(removed).toMatchObject({ status: 'applied' });

    // The client that held S: S is purged, and none of its rows or text comes back.
    const held = await pull(app, member, workspaceId, cursor, heldOf(before));
    expect(held.parsed?.purge.projects).toContain(world.ids.projectS);
    expectNone(held, secrets(world, world.ids.projectS), 'the member, up to date');
    // A client starting over gets the same nothing, not even a bootstrap of the project.
    const again = await pull(app, member, workspaceId, null);
    expect(again.parsed?.bootstrap.projects).not.toContain(world.ids.projectS);
    expectNone(again, secrets(world, world.ids.projectS), 'the member, starting over');

    // What it had queued is refused as if the project did not exist, and writes nothing.
    const results = await push(app, member, workspaceId, [
      { name: 'issue.set_title', args: { issue_id: world.ids.issueS, title: 'zq-late title' } },
      { name: 'comment.create', args: { id: uuid7(), issue_id: world.ids.issueS, body: 'zq-late comment' } },
      { name: 'issue.create', args: { id: uuid7(), project_id: world.ids.projectS, title: 'zq-late issue' } },
    ]);
    for (const result of results)
      expect(result, JSON.stringify(result)).toMatchObject({ status: 'rejected', code: 'not_found' });
    const owner = await pull(app, world.people.owner, workspaceId, null);
    expectAbsent(JSON.stringify(owner.body), 'zq-late', 'the owner');

    // What happens in the project after the removal never reaches them either: edits, comments, new issues.
    const cursorAfter = again.parsed?.cursor ?? '0';
    const afterwards = await push(app, world.people.owner, workspaceId, [
      { name: 'issue.set_title', args: { issue_id: world.ids.issueS, title: 'Title zq-after-removal' } },
      { name: 'comment.create', args: { id: uuid7(), issue_id: world.ids.issueS, body: 'Comment zq-after-removal' } },
      { name: 'issue.create', args: { id: uuid7(), project_id: world.ids.projectS, title: 'Issue zq-after-removal' } },
    ]);
    for (const result of afterwards) expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });
    const next = await pull(app, member, workspaceId, cursorAfter, heldOf(again));
    expectAbsent(JSON.stringify(next.body), 'zq-after-removal', 'the member, after the removal');
    expect(next.parsed?.changes.some((change) => change.entity === 'issue' && change.op === 'upsert')).toBe(false);
  });

  it('removed from the team: its projects, public and private, are purged and none of their rows comes back', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.projectMember;
    const before = await pull(app, member, workspaceId, null);
    const [removed] = await push(app, world.people.owner, workspaceId, [
      { name: 'team_member.remove', args: { team_id: world.ids.teamT, user_id: member } },
    ]);
    expect(removed).toMatchObject({ status: 'applied' });

    const after = await pull(app, member, workspaceId, before.parsed?.cursor ?? '0', heldOf(before));
    expect(after.parsed?.purge.teams).toContain(world.ids.teamT);
    expect(after.parsed?.purge.projects).toEqual(
      expect.arrayContaining([world.ids.projectP, world.ids.projectS, world.ids.projectA]),
    );
    expectNone(
      after,
      secrets(world, world.ids.projectP, world.ids.projectS, world.ids.projectA),
      'the former team member',
    );
    const [late] = await push(app, member, workspaceId, [
      { name: 'issue.set_status', args: { issue_id: world.ids.issueP, status: 'done' } },
    ]);
    expect(late).toMatchObject({ status: 'rejected', code: 'not_found' });
  });

  it('demoted from owner: the export and the owner endpoints are refused, what only owners saw is purged, and a queued owner action is not_found', async () => {
    const world = await fresh();
    const { workspaceId, db } = world;
    const second = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
    const before = await pull(app, second.userId, workspaceId, null);
    expect(before.parsed?.bootstrap.projects).toEqual(expect.arrayContaining([world.ids.projectS, world.ids.projectA]));
    const [demoted] = await push(app, world.people.owner, workspaceId, [
      { name: 'workspace_member.set_role', args: { user_id: second.userId, role: 'member' } },
    ]);
    expect(demoted).toMatchObject({ status: 'applied' });

    const who = as(app, second.userId);
    expect((await who.get(`/api/workspaces/${workspaceId}/export`)).status).toBe(403);
    expect((await who.get('/api/invitations')).status).toBe(403);
    expect((await who.post('/api/invitations/link', {})).status).toBe(403);
    const after = await pull(app, second.userId, workspaceId, before.parsed?.cursor ?? '0', heldOf(before));
    expect(after.parsed?.purge.projects).toEqual(expect.arrayContaining([world.ids.projectS, world.ids.projectA]));
    expect(after.parsed?.purge.teams).toEqual(expect.arrayContaining([world.ids.teamT, world.ids.teamB]));
    expectNone(after, secrets(world, world.ids.projectS, world.ids.projectA), 'the demoted owner');
    const [late] = await push(app, second.userId, workspaceId, [
      { name: 'project.rename', args: { project_id: world.ids.projectS, name: 'zq-late rename' } },
    ]);
    expect(late).toMatchObject({ status: 'rejected', code: 'not_found' });
  });

  it('a project made private: people outside it lose it in their next pull, and their assigned issues there are unassigned', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.teamMember;
    const before = await pull(app, member, workspaceId, null);
    expect(before.parsed?.bootstrap.projects).toContain(world.ids.projectP);
    const [changed] = await push(app, world.people.owner, workspaceId, [
      { name: 'project.set_access', args: { project_id: world.ids.projectP, access: 'private', member_ids: [] } },
    ]);
    expect(changed).toMatchObject({ status: 'applied' });

    const after = await pull(app, member, workspaceId, before.parsed?.cursor ?? '0', heldOf(before));
    expect(after.parsed?.purge.projects).toContain(world.ids.projectP);
    expectNone(
      after,
      secrets(world, world.ids.projectP).filter((row) => row.entity !== 'saved_view'),
      'the team member',
    );
    const [late] = await push(app, member, workspaceId, [
      { name: 'comment.create', args: { id: uuid7(), issue_id: world.ids.issueP, body: 'zq-late comment' } },
    ]);
    expect(late).toMatchObject({ status: 'rejected', code: 'not_found' });
  });

  it('a stored result is not a way back in: replaying an applied mutation after removal is 404, and another person replaying its client is 409', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.projectMember;
    const envelope = {
      mutation_id: uuid7(),
      name: 'issue.set_title',
      args: { issue_id: world.ids.issueS, title: 'zq-stored title' },
    };
    const clientId = uuid7();
    const body = { protocol_version: 1, workspace_id: workspaceId, client_id: clientId, mutations: [envelope] };
    const first = await as(app, member).post('/api/sync/push', body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ results: [{ status: 'applied' }] });

    // Someone else, in the workspace, with the same client and mutation: refused, and none of the first's results.
    const other = await as(app, world.people.owner).post('/api/sync/push', body);
    expect(other.status).toBe(409);
    expectAbsent(JSON.stringify(other.body), 'applied', 'the other person');

    await push(app, world.people.owner, workspaceId, [{ name: 'workspace_member.remove', args: { user_id: member } }]);
    noticeOf(await as(app, member).post('/api/sync/push', body));
  });

  it.runIf(!(notImplementedMutations as readonly string[]).includes('assignment.mark_all_seen'))(
    'a marker goes with the access: after the removal the person has none to mark, and marking all writes nothing',
    async () => {
      const world = await fresh();
      const { workspaceId } = world;
      const member = world.people.projectMember;
      const before = await pull(app, member, workspaceId, null);
      expect(before.parsed?.changes.some((change) => change.entity === 'assignment_marker')).toBe(true);
      await push(app, world.people.owner, workspaceId, [
        { name: 'project_member.remove', args: { project_id: world.ids.projectS, user_id: member } },
      ]);
      const after = await pull(app, member, workspaceId, null);
      expect(after.parsed?.changes.some((change) => change.entity === 'assignment_marker')).toBe(false);
      const seq = JSON.stringify((await pull(app, member, workspaceId, null)).parsed?.cursor);
      const [all] = await push(app, member, workspaceId, [{ name: 'assignment.mark_all_seen', args: {} }]);
      expect(all).toMatchObject({ status: 'applied' });
      expect(JSON.stringify((await pull(app, member, workspaceId, null)).parsed?.cursor)).toBe(seq);
      const [one] = await push(app, member, workspaceId, [
        { name: 'assignment.mark_seen', args: { issue_id: world.ids.issueS } },
      ]);
      expect(one).toMatchObject({ status: 'rejected', code: 'not_found' });
    },
  );
  it('a notification goes with the access (P8): after the removal it is purged, never sent again, and marking it is not_found', async () => {
    const world = await fresh();
    const { workspaceId } = world;
    const member = world.people.projectMember;
    const noteId = notificationNamed(world, 'projectMember', 'secret');
    const before = await pull(app, member, workspaceId, null);
    const sent = (answer: typeof before) => (entity: string) =>
      answer.parsed?.changes.filter((change) => change.entity === entity).map((change) => change.id) ?? [];
    expect(sent(before)('notification')).toContain(noteId);
    expect(sent(before)('issue_subscription')).toHaveLength(1);
    expect(sent(before)('notification_preference')).toHaveLength(0);

    await push(app, world.people.owner, workspaceId, [
      { name: 'project_member.remove', args: { project_id: world.ids.projectS, user_id: member } },
    ]);
    const after = await pull(app, member, workspaceId, before.parsed?.cursor ?? '0', heldOf(before));
    expect(after.parsed?.purge.projects).toContain(world.ids.projectS);
    expectNone(after, secrets(world, world.ids.projectS), 'the removed member');
    const fresh1 = await pull(app, member, workspaceId, null);
    expect(sent(fresh1)('notification')).toEqual([]);
    expect(sent(fresh1)('issue_subscription')).toEqual([]);

    const seq = JSON.stringify(fresh1.parsed?.cursor);
    const results = await push(app, member, workspaceId, [
      { name: 'notification.mark_read', args: { notification_id: noteId } },
      { name: 'notification.mark_all_read', args: {} },
      { name: 'issue.subscribe', args: { issue_id: world.ids.issueS } },
    ]);
    expect(results[0]).toMatchObject({ status: 'rejected', code: 'not_found' });
    expect(results[1]).toMatchObject({ status: 'applied' });
    expect(results[2]).toMatchObject({ status: 'rejected', code: 'not_found' });
    expect(JSON.stringify((await pull(app, member, workspaceId, null)).parsed?.cursor)).toBe(seq);
  });
});
