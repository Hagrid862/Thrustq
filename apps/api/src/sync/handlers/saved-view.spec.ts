import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
  DEFAULT_DISPLAY_OPTIONS,
} from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import {
  activityEvent,
  change,
  projectMember,
  savedView,
  teamMember as teamMemberTable,
  workspaceMember,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createProject,
  createProjectMember,
  createSavedView,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The saved view mutations through the real endpoint (#128, #444): personal views in the user scope, and views shared
// with a team in the team scope. `saved_view.create`, `.update`, `.delete` and `.set_sharing` (offline), their changes,
// what a pull brings to whom, and the leak test: a personal view is visible only to its owner, a shared one only to the
// people of its team, and a personal view of a project the person lost keeps working.

let counter = 0;
const uuid7 = () => `0193f600-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('saved view mutations', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());

  const owner = () => fixture.viewers.owner.actor.userId;
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const projectMemberId = () => fixture.viewers.projectMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const workspaceId = () => fixture.workspace.id;
  const publicProjectId = () => fixture.public.project.id;
  const privateProjectId = () => fixture.private.project.id;

  const pushAs = async (userId: string, mutations: MutationEnvelope[]): Promise<MutationResultEntry[]> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await pushAs(userId, [{ mutation_id: uuid7(), name, args }]);
    if (!result) throw new Error('expected one result');
    return result;
  };
  const code = (result: MutationResultEntry) => (result.status === 'rejected' ? result.code : result.status);

  const base = { filters: {}, layout: 'list' };
  const create = (userId: string, args: Record<string, unknown>) =>
    run(userId, 'saved_view.create', { id: uuid7(), name: 'My view', scope: 'my_issues', ...base, ...args });
  /** Creates a view and returns its id. Fails the test when the server doesn't apply it. */
  const makeView = async (userId: string, args: Record<string, unknown> = {}) => {
    const id = uuid7();
    const result = await run(userId, 'saved_view.create', {
      id,
      name: 'My view',
      scope: 'my_issues',
      ...base,
      ...args,
    });
    expect(result.status).toBe('applied');
    return id;
  };
  const update = (userId: string, savedViewId: string, args: Record<string, unknown>) =>
    run(userId, 'saved_view.update', { saved_view_id: savedViewId, ...args });
  const remove = (userId: string, savedViewId: string) =>
    run(userId, 'saved_view.delete', { saved_view_id: savedViewId });

  const pull = async (
    userId: string,
    cursor: string | null,
    held: { teams: string[]; projects: string[] } = { teams: [], projects: [] },
  ) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held })
      .expect(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return parsed;
  };
  const baseline = async (userId: string) => {
    const first = await pull(userId, null);
    return { cursor: first.cursor, held: { teams: first.bootstrap.teams, projects: first.bootstrap.projects } };
  };
  const since = (userId: string, from: Awaited<ReturnType<typeof baseline>>) => pull(userId, from.cursor, from.held);
  const viewChanges = (pulled: Awaited<ReturnType<typeof pull>>) =>
    pulled.changes.flatMap((entry) => (entry.entity === 'saved_view' ? [entry] : []));

  const rowOf = async (id: string) => (await database.db.select().from(savedView).where(eq(savedView.id, id)))[0];
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

  describe('saved_view.create', () => {
    it('is offline in the registry', async () => {
      const { mutationRegistry } = await import('@thrustq/shared');
      for (const name of ['saved_view.create', 'saved_view.update', 'saved_view.delete'] as const) {
        expect(mutationRegistry.get(name).online).toBe(false);
      }
    });

    it('stores a view of My issues, of a team and of a project for its owner, with the name trimmed', async () => {
      const filters = { status: ['todo', 'in_progress'], priority: ['urgent'], assignee_ids: [owner(), null] };
      const cases = [
        { scope: 'my_issues', name: '  Mine  ', filters, layout: 'board' },
        { scope: 'team', name: 'Team view', team_id: fixture.team.id, filters: {}, layout: 'list' },
        { scope: 'project', name: 'Project view', project_id: publicProjectId(), filters, layout: 'list' },
      ];
      for (const args of cases) {
        const id = uuid7();
        expect(await run(teamMember(), 'saved_view.create', { id, ...args })).toMatchObject({
          status: 'applied',
          result: {},
        });
        expect(await rowOf(id)).toMatchObject({
          userId: teamMember(),
          workspaceId: workspaceId(),
          name: args.name.trim(),
          scope: args.scope,
          projectId: args.project_id ?? null,
          teamId: args.team_id ?? null,
          filters: args.filters,
          layout: args.layout,
        });
        const [logged] = await changesOf(id);
        expect(logged).toMatchObject({
          entity: 'saved_view',
          op: 'upsert',
          workspaceId: workspaceId(),
          userId: teamMember(),
          projectId: null,
          refProjectId: null,
          teamId: null,
        });
      }
    });

    it('writes no Activity: a view is not issue data', async () => {
      const before = await database.db.select().from(activityEvent);
      await makeView(owner());
      expect(await database.db.select().from(activityEvent)).toHaveLength(before.length);
    });

    it('rejects arguments the registry refuses, and writes nothing', async () => {
      const before = await database.db.select().from(savedView);
      const bad = [
        { scope: 'project' }, // no project
        { scope: 'project', project_id: publicProjectId(), team_id: fixture.team.id },
        { scope: 'team', project_id: publicProjectId() },
        { scope: 'my_issues', project_id: publicProjectId() },
        { scope: 'my_issues', filters: { unknown: ['x'] } },
        { scope: 'my_issues', filters: { status: ['todo', 'todo'] } },
        { scope: 'my_issues', filters: { status: ['nope'] } },
        { scope: 'my_issues', layout: 'table' },
        { scope: 'my_issues', name: '   ' },
        { scope: 'my_issues', user_id: owner() },
      ];
      for (const args of bad) expect(code(await create(owner(), args)), JSON.stringify(args)).toBe('validation_failed');
      expect(await database.db.select().from(savedView)).toHaveLength(before.length);
    });

    it('needs the project or the team to be visible: not_found for one the person cannot see, or that is elsewhere', async () => {
      const elsewhere = await createWorkspace(database.db);
      const otherTeam = await createTeam(database.db, { workspaceId: elsewhere.id });
      const otherProject = await createProject(database.db, { teamId: otherTeam.id });
      const attempts = [
        // A private project the person is not a member of, a project and a team of another workspace, a project that
        // doesn't exist.
        { userId: teamMember(), args: { scope: 'project', project_id: privateProjectId() } },
        { userId: nonMember(), args: { scope: 'project', project_id: publicProjectId() } },
        { userId: nonMember(), args: { scope: 'team', team_id: fixture.team.id } },
        { userId: owner(), args: { scope: 'project', project_id: otherProject.id } },
        { userId: owner(), args: { scope: 'team', team_id: otherTeam.id } },
        { userId: owner(), args: { scope: 'project', project_id: uuid7() } },
      ];
      for (const { userId, args } of attempts) {
        const id = uuid7();
        expect(code(await create(userId, { id, ...args })), JSON.stringify(args)).toBe('not_found');
        expect(await rowOf(id)).toBeUndefined();
      }
    });

    it('answers id_conflict for an id that is in use, whoever owns it, and keeps the first view as it was', async () => {
      const id = await makeView(owner(), { name: 'First' });
      expect(code(await create(owner(), { id, name: 'Again' }))).toBe('id_conflict');
      expect(code(await create(teamMember(), { id, name: 'Stolen' }))).toBe('id_conflict');
      expect(await rowOf(id)).toMatchObject({ userId: owner(), name: 'First' });
    });

    it('reaches the owner through a pull, and nobody else', async () => {
      const members = [owner(), teamMember(), projectMemberId(), nonMember()];
      const before = await Promise.all(members.map(baseline));
      const id = await makeView(teamMember(), { name: 'Only mine' });
      for (const [index, viewer] of members.entries()) {
        const pulled = await since(viewer, before[index] as Awaited<ReturnType<typeof baseline>>);
        const seen = viewChanges(pulled);
        if (viewer === teamMember()) {
          expect(seen).toEqual([
            expect.objectContaining({
              id,
              op: 'upsert',
              row: expect.objectContaining({ id, name: 'Only mine', user_id: teamMember(), scope: 'my_issues' }),
            }),
          ]);
        } else {
          expect(seen, viewer).toEqual([]);
          expect(JSON.stringify(pulled), viewer).not.toContain(id);
          expect(JSON.stringify(pulled), viewer).not.toContain('Only mine');
        }
      }
    });
  });

  describe('saved_view.update', () => {
    it('renames the view, replaces its filters, or changes its layout, and nothing else', async () => {
      const id = await makeView(teamMember(), {
        scope: 'project',
        project_id: publicProjectId(),
        filters: { status: ['todo'] },
      });
      expect(await update(teamMember(), id, { name: '  Renamed ' })).toMatchObject({ status: 'applied', result: {} });
      expect(await rowOf(id)).toMatchObject({ name: 'Renamed', filters: { status: ['todo'] }, layout: 'list' });
      expect(await update(teamMember(), id, { filters: { priority: ['high'], label_ids: [] } })).toMatchObject({
        status: 'applied',
      });
      expect(await rowOf(id)).toMatchObject({ name: 'Renamed', filters: { priority: ['high'], label_ids: [] } });
      expect(await update(teamMember(), id, { layout: 'board', name: 'Board' })).toMatchObject({ status: 'applied' });
      expect(await rowOf(id)).toMatchObject({
        name: 'Board',
        layout: 'board',
        scope: 'project',
        projectId: publicProjectId(),
        teamId: null,
      });
      const log = await changesOf(id);
      expect(log.map((entry) => [entry.op, entry.userId, entry.projectId])).toEqual([
        ['upsert', teamMember(), null],
        ['upsert', teamMember(), null],
        ['upsert', teamMember(), null],
        ['upsert', teamMember(), null],
      ]);
    });

    it('is a no-op that writes no change for the values the view already has', async () => {
      const id = await makeView(owner(), { name: 'Same', filters: { status: ['todo', 'done'] }, layout: 'board' });
      const before = await changesOf(id);
      expect(
        await update(owner(), id, { name: 'Same', filters: { status: ['todo', 'done'] }, layout: 'board' }),
      ).toMatchObject({ status: 'applied', result: {} });
      expect(await changesOf(id)).toHaveLength(before.length);
    });

    it('rejects an update that changes nothing, a scope or a project, or an unknown key', async () => {
      const id = await makeView(owner());
      for (const args of [{}, { scope: 'team' }, { project_id: publicProjectId() }, { user_id: teamMember() }]) {
        expect(code(await update(owner(), id, args)), JSON.stringify(args)).toBe('validation_failed');
      }
      expect(await rowOf(id)).toMatchObject({ scope: 'my_issues', projectId: null, userId: owner() });
    });

    it("is not_found for another person's view, for any role, and leaves it alone", async () => {
      const id = await makeView(teamMember(), { name: 'Private to me' });
      for (const userId of [owner(), projectMemberId(), nonMember()]) {
        expect(code(await update(userId, id, { name: 'Hijacked' })), userId).toBe('not_found');
      }
      expect(await rowOf(id)).toMatchObject({ name: 'Private to me', userId: teamMember() });
      expect(code(await update(teamMember(), uuid7(), { name: 'Nothing' }))).toBe('not_found');
    });

    it('brings the new row to the owner, on every device', async () => {
      const id = await makeView(owner());
      const before = await baseline(owner());
      await update(owner(), id, { name: 'Changed' });
      expect(viewChanges(await since(owner(), before))).toEqual([
        expect.objectContaining({ id, op: 'upsert', row: expect.objectContaining({ name: 'Changed' }) }),
      ]);
    });
  });

  describe('filters v2 (#420)', () => {
    const v2 = {
      version: 2,
      match: 'any',
      conditions: [
        { field: 'status', op: 'is_none_of', values: ['done', 'canceled'] },
        { field: 'assignee', op: 'is_any_of', values: [null] },
        { field: 'label', op: 'is_empty' },
      ],
    };

    it('stores a v2 filter as sent, under the same mutation names, and a pull brings it back as sent', async () => {
      const before = await baseline(owner());
      const id = await makeView(owner(), { filters: v2 });
      expect(await rowOf(id)).toMatchObject({ filters: v2 });
      expect(viewChanges(await since(owner(), before))).toEqual([
        expect.objectContaining({ id, op: 'upsert', row: expect.objectContaining({ filters: v2 }) }),
      ]);
    });

    it('keeps an MVP view as it was stored, and delivers it unchanged', async () => {
      const mvp = { status: ['todo'], assignee_ids: [null, owner()] };
      const before = await baseline(owner());
      const id = await makeView(owner(), { filters: mvp });
      expect(await rowOf(id)).toMatchObject({ filters: mvp });
      expect(viewChanges(await since(owner(), before))).toEqual([
        expect.objectContaining({ id, row: expect.objectContaining({ filters: mvp }) }),
      ]);
    });

    it('replaces the MVP filters with v2 on an update, and an equal v2 after that is a no-op', async () => {
      const id = await makeView(owner(), { filters: { status: ['todo'] } });
      expect(await update(owner(), id, { filters: v2 })).toMatchObject({ status: 'applied' });
      expect(await rowOf(id)).toMatchObject({ filters: v2 });
      const logged = (await changesOf(id)).length;
      // The same filter with its keys in another order is the same filter.
      const reordered = { conditions: [...v2.conditions].map((c) => ({ ...c })), match: 'any', version: 2 };
      expect(await update(owner(), id, { filters: reordered })).toMatchObject({ status: 'applied' });
      expect(await changesOf(id)).toHaveLength(logged);
      expect(await update(owner(), id, { filters: { ...v2, match: 'all' } })).toMatchObject({ status: 'applied' });
      expect(await changesOf(id)).toHaveLength(logged + 1);
    });

    it('rejects a filter that is neither shape, mixes them, or has a bad condition', async () => {
      const bad = [
        { version: 2, match: 'some', conditions: [] },
        { version: 2, match: 'all' },
        { version: 3, match: 'all', conditions: [] },
        { version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: ['blocked'] }] },
        { version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: [] }] },
        { version: 2, match: 'all', conditions: [{ field: 'label', op: 'is_empty', values: [] }] },
        { version: 2, match: 'all', conditions: [{ field: 'due', op: 'is_empty' }] },
        {
          version: 2,
          match: 'all',
          conditions: Array.from({ length: 21 }, () => ({ field: 'label', op: 'is_empty' })),
        },
        { ...v2, status: ['todo'] },
      ];
      for (const filters of bad) {
        expect(code(await create(owner(), { filters })), JSON.stringify(filters)).toBe('validation_failed');
      }
    });
  });

  describe('saved_view.delete', () => {
    it('removes the view and sends a delete to the owner', async () => {
      const id = await makeView(teamMember());
      const before = await baseline(teamMember());
      expect(await remove(teamMember(), id)).toMatchObject({ status: 'applied', result: {} });
      expect(await rowOf(id)).toBeUndefined();
      const [, deleted] = await changesOf(id);
      expect(deleted).toMatchObject({ op: 'delete', userId: teamMember(), projectId: null });
      expect(viewChanges(await since(teamMember(), before))).toEqual([expect.objectContaining({ id, op: 'delete' })]);
    });

    it("is not_found for another person's view and for one already deleted", async () => {
      const id = await makeView(teamMember());
      for (const userId of [owner(), projectMemberId(), nonMember()]) {
        expect(code(await remove(userId, id)), userId).toBe('not_found');
      }
      expect(await rowOf(id)).toBeDefined();
      await remove(teamMember(), id);
      expect(code(await remove(teamMember(), id))).toBe('not_found');
      expect(code(await remove(teamMember(), uuid7()))).toBe('not_found');
    });

    it('tells nobody else: their pull has no change for it', async () => {
      const before = await baseline(owner());
      const id = await makeView(teamMember());
      await remove(teamMember(), id);
      const pulled = await since(owner(), before);
      expect(viewChanges(pulled)).toEqual([]);
      expect(JSON.stringify(pulled)).not.toContain(id);
    });
  });

  describe('the person who owns them', () => {
    it("sends a first sync with the person's own views only, whoever made the others", async () => {
      const mine = await makeView(projectMemberId(), { name: 'Mine' });
      const theirs = await makeView(owner(), { name: 'Theirs' });
      const first = await pull(projectMemberId(), null);
      const ids = viewChanges(first).map((entry) => entry.id);
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
      expect(JSON.stringify(first)).not.toContain('Theirs');
      for (const entry of viewChanges(first)) {
        expect('row' in entry && entry.row.user_id).toBe(projectMemberId());
      }
    });

    it('gives a person who left the workspace nothing, and the owner keeps theirs', async () => {
      const left = fixture.viewers.removedMember.actor.userId;
      const id = await makeView(owner());
      await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, left)
        .send({ protocol_version: 1, workspace_id: workspaceId(), cursor: null, held: { teams: [], projects: [] } })
        .expect(404);
      expect(code(await run(owner(), 'saved_view.update', { saved_view_id: id, name: 'Still mine' }))).toBe('applied');
    });

    it('is not reachable from another workspace: a push there is not_found', async () => {
      const id = await makeView(owner());
      const elsewhere = await createWorkspaceMember(database.db, { role: 'owner' });
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, elsewhere.userId)
        .send({
          protocol_version: 1,
          workspace_id: elsewhere.workspaceId,
          client_id: uuid7(),
          mutations: [{ mutation_id: uuid7(), name: 'saved_view.delete', args: { saved_view_id: id } }],
        })
        .expect(200);
      const parsed = pushResponseSchema.parse(response.body);
      expect(parsed.type === 'results' && parsed.results.map(code)).toEqual(['not_found']);
      expect(await rowOf(id)).toBeDefined();
    });
  });

  describe('a view of a project the person lost', () => {
    it('keeps working: it is still delivered and editable, but can no longer be shared', async () => {
      const person = await createProjectMember(database.db, { projectId: privateProjectId() });
      const userId = person.userId;
      const id = await makeView(userId, {
        name: 'Security',
        scope: 'project',
        project_id: privateProjectId(),
        filters: { status: ['todo'] },
      });
      const before = await baseline(userId);
      expect(before.held.projects).toContain(privateProjectId());

      // The person loses the project (the removal's own writes are not under test here).
      await database.db.delete(projectMember).where(eq(projectMember.id, person.id));

      const pulled = await since(userId, before);
      expect(pulled.purge.projects).toEqual([privateProjectId()]);
      // Purging the project takes none of the person's views with it; they simply match nothing now.
      const first = await pull(userId, null);
      expect(viewChanges(first)).toEqual([
        expect.objectContaining({
          id,
          row: expect.objectContaining({ project_id: privateProjectId(), scope: 'project', name: 'Security' }),
        }),
      ]);
      expect(first.bootstrap.projects).not.toContain(privateProjectId());
      expect(JSON.stringify(first.changes.filter((entry) => entry.entity !== 'saved_view'))).not.toContain(
        fixture.private.issue.title,
      );

      expect(await update(userId, id, { name: 'Security, renamed' })).toMatchObject({ status: 'applied' });
      // Still a member of the team, but not of the project: not theirs to share with it.
      expect(code(await run(userId, 'saved_view.set_sharing', { saved_view_id: id, team_id: fixture.team.id }))).toBe(
        'not_found',
      );
      expect(await rowOf(id)).toMatchObject({ name: 'Security, renamed', sharedWithTeamId: null });
      expect(await remove(userId, id)).toMatchObject({ status: 'applied' });
    });

    it('refuses a create for a project the person can no longer see', async () => {
      // A view made offline may arrive after the person lost its project: the create is `not_found` and the client
      // drops the view (the server side of the dangling rule).
      const person = await createProjectMember(database.db, { projectId: privateProjectId() });
      await database.db.delete(projectMember).where(eq(projectMember.id, person.id));
      const id = uuid7();
      expect(code(await create(person.userId, { id, scope: 'project', project_id: privateProjectId() }))).toBe(
        'not_found',
      );
      expect(await rowOf(id)).toBeUndefined();
    });
  });

  // Shared views (#444, P5): a view is the creator's until they share it with its team. Then everybody who sees the team
  // (and the project, for a view of one) receives it, and only the creator changes it.
  describe('saved_view.set_sharing', () => {
    const share = (userId: string, savedViewId: string, teamId: string | null) =>
      run(userId, 'saved_view.set_sharing', { saved_view_id: savedViewId, team_id: teamId });
    const teamId = () => fixture.team.id;
    const idsOf = (pulled: Awaited<ReturnType<typeof pull>>, op: 'upsert' | 'delete' = 'upsert') =>
      viewChanges(pulled)
        .filter((entry) => entry.op === op)
        .map((entry) => entry.id);

    it('is offline in the registry, and is an own-rows mutation of the leak suite', async () => {
      const { mutationRegistry } = await import('@thrustq/shared');
      expect(mutationRegistry.get('saved_view.set_sharing').online).toBe(false);
    });

    it('shares a team view: one upsert in the team scope, delivered to the team and to the owners, to nobody else', async () => {
      const id = await makeView(teamMember(), { name: 'zq-shared team view', scope: 'team', team_id: teamId() });
      const people = [teamMember(), projectMemberId(), owner(), nonMember()];
      const before = new Map(
        await Promise.all(people.map(async (userId) => [userId, await baseline(userId)] as const)),
      );

      expect(await share(teamMember(), id, teamId())).toMatchObject({ status: 'applied', result: {} });
      expect(await rowOf(id)).toMatchObject({ sharedWithTeamId: teamId(), userId: teamMember() });
      const last = (await changesOf(id)).at(-1);
      expect(last).toMatchObject({ op: 'upsert', teamId: teamId(), userId: null, projectId: null });

      for (const userId of [teamMember(), projectMemberId(), owner()]) {
        const pulled = await since(userId, before.get(userId) as never);
        expect(idsOf(pulled), userId).toEqual([id]);
        expect(viewChanges(pulled)[0]).toMatchObject({ row: { shared_with_team_id: teamId(), user_id: teamMember() } });
      }
      // A person who doesn't see the team never receives it: not the row, not the name, not the id.
      const pulled = await since(nonMember(), before.get(nonMember()) as never);
      expect(JSON.stringify(pulled)).not.toContain(id);
      expect(JSON.stringify(pulled)).not.toContain('zq-shared team view');
      expect(JSON.stringify(await pull(nonMember(), null))).not.toContain(id);
      // A first sync of a member brings it too.
      expect(idsOf(await pull(projectMemberId(), null))).toContain(id);
    });

    it('keeps a personal view personal: nobody but its creator receives it, before and after others share theirs', async () => {
      const personal = await makeView(teamMember(), { scope: 'team', team_id: teamId(), name: 'zq-still personal' });
      const shared = await makeView(owner(), { scope: 'team', team_id: teamId() });
      await share(owner(), shared, teamId());
      const first = await pull(projectMemberId(), null);
      expect(idsOf(first)).toContain(shared);
      expect(idsOf(first)).not.toContain(personal);
      expect(JSON.stringify(first)).not.toContain('zq-still personal');
    });

    it('shares a view of a project with its team: delivered only to people who also see the project', async () => {
      const id = await makeView(projectMemberId(), {
        name: 'zq-shared secret view',
        scope: 'project',
        project_id: privateProjectId(),
      });
      const before = {
        member: await baseline(projectMemberId()),
        team: await baseline(teamMember()),
        owner: await baseline(owner()),
      };
      expect(await share(projectMemberId(), id, teamId())).toMatchObject({ status: 'applied' });
      expect((await changesOf(id)).at(-1)).toMatchObject({
        op: 'upsert',
        teamId: teamId(),
        projectId: privateProjectId(),
        userId: null,
      });
      expect(idsOf(await since(projectMemberId(), before.member))).toEqual([id]);
      expect(idsOf(await since(owner(), before.owner))).toEqual([id]);
      // In the team, not in the private project: not the id of the project, not the name of the view.
      const hidden = await since(teamMember(), before.team);
      expect(JSON.stringify(hidden)).not.toContain(id);
      expect(JSON.stringify(hidden)).not.toContain('zq-shared secret view');
      expect(JSON.stringify(await pull(teamMember(), null))).not.toContain('zq-shared secret view');
    });

    it('makes a shared view personal again: the people who held it get a delete, nobody else is sent anything', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: teamId(), name: 'zq-unshared view' });
      await share(teamMember(), id, teamId());
      // Pulled while it was shared: they hold it.
      const heldBy = { member: await baseline(projectMemberId()), owner: await baseline(owner()) };
      const outside = await baseline(nonMember());
      const creator = await baseline(teamMember());

      expect(await share(teamMember(), id, null)).toMatchObject({ status: 'applied', result: {} });
      expect(await rowOf(id)).toMatchObject({ sharedWithTeamId: null });
      const [shared, dropped, personal] = (await changesOf(id)).slice(-3);
      expect(shared).toMatchObject({ op: 'upsert', teamId: teamId(), userId: null });
      // First the delete in the scope the team held it under, then the creator's own.
      expect(dropped).toMatchObject({ op: 'delete', teamId: teamId(), userId: null });
      expect(personal).toMatchObject({ op: 'upsert', teamId: null, userId: teamMember() });

      expect(idsOf(await since(projectMemberId(), heldBy.member), 'delete')).toEqual([id]);
      expect(idsOf(await since(owner(), heldBy.owner), 'delete')).toEqual([id]);
      expect(viewChanges(await since(nonMember(), outside))).toEqual([]);
      // The creator keeps their view, as an upsert in the user scope.
      expect(idsOf(await since(teamMember(), creator))).toEqual([id]);
      expect(idsOf(await pull(teamMember(), null))).toContain(id);
      expect(idsOf(await pull(projectMemberId(), null))).not.toContain(id);
    });

    it('drops a person who pulled between the share and the unshare, even when both are in one pull window', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: teamId() });
      const before = await baseline(projectMemberId());
      await share(teamMember(), id, teamId());
      await share(teamMember(), id, null);
      // The window holds the share and the unshare: the last change is the creator's, but the team's delete is in it.
      const pulled = await since(projectMemberId(), before);
      expect(idsOf(pulled, 'upsert')).toEqual([]);
      expect(idsOf(pulled, 'delete')).toEqual([id]);
    });

    it('writes nothing for what is already so', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: teamId() });
      const logged = (await changesOf(id)).length;
      expect(await share(teamMember(), id, null)).toMatchObject({ status: 'applied' });
      expect(await changesOf(id)).toHaveLength(logged);
      await share(teamMember(), id, teamId());
      expect(await changesOf(id)).toHaveLength(logged + 1);
      expect(await share(teamMember(), id, teamId())).toMatchObject({ status: 'applied' });
      expect(await changesOf(id)).toHaveLength(logged + 1);
    });

    it('refuses My issues, and a team that is not the view’s own, with validation_failed', async () => {
      const mine = await makeView(teamMember());
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const home = await makeView(owner(), { scope: 'team', team_id: teamId() });
      const ofProject = await makeView(owner(), { scope: 'project', project_id: publicProjectId() });
      // The owner sees every team, so the team is visible and the rule is what refuses.
      for (const [view, userId, team] of [
        [mine, teamMember(), teamId()],
        [home, owner(), other.id],
        [ofProject, owner(), other.id],
      ] as const) {
        expect(await share(userId, view, team), view).toMatchObject({ status: 'rejected', code: 'validation_failed' });
        expect((await rowOf(view))?.sharedWithTeamId).toBeNull();
      }
      // A view of a project is shared with the team of the project.
      expect(await share(owner(), ofProject, teamId())).toMatchObject({ status: 'applied' });
    });

    it('is not_found for a team the person cannot see, and for another person’s personal view', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const view = await makeView(teamMember(), { scope: 'team', team_id: teamId() });
      expect(code(await share(teamMember(), view, other.id))).toBe('not_found');
      expect(code(await share(teamMember(), view, uuid7()))).toBe('not_found');
      for (const userId of [owner(), projectMemberId(), nonMember()]) {
        expect(code(await share(userId, view, teamId())), userId).toBe('not_found');
        expect(code(await share(userId, view, null)), userId).toBe('not_found');
      }
      expect(code(await share(teamMember(), uuid7(), teamId()))).toBe('not_found');
      expect((await rowOf(view))?.sharedWithTeamId).toBeNull();
    });

    it('lets only the creator share, change or delete a shared view: forbidden for the people it is shared with', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: teamId(), name: 'Shared' });
      await share(teamMember(), id, teamId());
      const logged = (await changesOf(id)).length;
      for (const userId of [projectMemberId(), owner()]) {
        expect(code(await update(userId, id, { name: 'zq-planted' })), userId).toBe('forbidden');
        expect(code(await remove(userId, id)), userId).toBe('forbidden');
        expect(code(await share(userId, id, null)), userId).toBe('forbidden');
        expect(code(await share(userId, id, teamId())), userId).toBe('forbidden');
      }
      // Somebody who doesn't see the team has no view of it to refuse: the answer is the one for a missing row.
      for (const name of ['saved_view.update', 'saved_view.delete'] as const) {
        const [result] = await pushAs(nonMember(), [
          {
            mutation_id: uuid7(),
            name,
            args: { saved_view_id: id, ...(name === 'saved_view.update' ? { name: 'x' } : {}) },
          },
        ]);
        expect(code(result as MutationResultEntry), name).toBe('not_found');
      }
      expect(code(await share(nonMember(), id, null))).toBe('not_found');
      expect(await rowOf(id)).toMatchObject({ name: 'Shared', sharedWithTeamId: teamId() });
      expect(await changesOf(id)).toHaveLength(logged);
    });

    it('sends the team the creator’s edits and the delete of a shared view', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: teamId(), name: 'Before' });
      await share(teamMember(), id, teamId());
      const member = await baseline(projectMemberId());
      expect(await update(teamMember(), id, { name: 'After' })).toMatchObject({ status: 'applied' });
      expect(viewChanges(await since(projectMemberId(), member))).toEqual([
        expect.objectContaining({ id, op: 'upsert', row: expect.objectContaining({ name: 'After' }) }),
      ]);
      const later = await baseline(projectMemberId());
      expect(await remove(teamMember(), id)).toMatchObject({ status: 'applied' });
      expect((await changesOf(id)).at(-1)).toMatchObject({ op: 'delete', teamId: teamId(), userId: null });
      expect(idsOf(await since(projectMemberId(), later), 'delete')).toEqual([id]);
    });

    it('is lost with the team: a person who leaves it is told to purge it, and is not sent it again', async () => {
      const creator = await createTeamMember(database.db, { teamId: teamId() });
      const person = await createTeamMember(database.db, { teamId: teamId() });
      const id = await makeView(creator.userId, { scope: 'team', team_id: teamId(), name: 'zq-team-only view' });
      await share(creator.userId, id, teamId());
      const held = await baseline(person.userId);
      expect(idsOf(await pull(person.userId, null))).toContain(id);

      await database.db.delete(teamMemberTable).where(eq(teamMemberTable.id, person.id));
      const pulled = await since(person.userId, held);
      expect(pulled.purge.teams).toEqual([teamId()]);
      const first = await pull(person.userId, null);
      expect(JSON.stringify(first)).not.toContain(id);
      expect(JSON.stringify(first)).not.toContain('zq-team-only view');
      // The creator, who stays, still has it; and so does the person who joins the team later, in the bootstrap.
      expect(idsOf(await pull(creator.userId, null))).toContain(id);
      await database.db.insert(teamMemberTable).values({ teamId: teamId(), userId: person.userId });
      const back = await pull(person.userId, null);
      expect(idsOf(back)).toContain(id);
    });
  });

  describe('a shared view whose creator lost access to it', () => {
    const share = (userId: string, savedViewId: string, teamId: string | null) =>
      run(userId, 'saved_view.set_sharing', { saved_view_id: savedViewId, team_id: teamId });
    const teamId = () => fixture.team.id;

    /** A view somebody shared, the row that gives them the access they are about to lose, and the changes so far. */
    const sharedBy = async (of: 'team' | 'project') => {
      const person =
        of === 'team'
          ? await createTeamMember(database.db, { teamId: teamId() })
          : await createProjectMember(database.db, { projectId: privateProjectId() });
      const id = await makeView(person.userId, {
        name: 'Left behind',
        scope: of,
        ...(of === 'team' ? { team_id: teamId() } : { project_id: privateProjectId() }),
      });
      expect((await share(person.userId, id, teamId())).status).toBe('applied');
      const lose = () =>
        of === 'team'
          ? database.db.delete(teamMemberTable).where(eq(teamMemberTable.id, person.id))
          : database.db.delete(projectMember).where(eq(projectMember.id, person.id));
      return { id, creator: person.userId, lose, logged: (await changesOf(id)).length };
    };

    it.each(['team', 'project'] as const)('refuses its creator every change (%s view)', async (of) => {
      const { id, creator, lose, logged } = await sharedBy(of);
      await lose();

      expect(code(await update(creator, id, { name: 'zq-changed from outside' }))).toBe('not_found');
      expect(code(await share(creator, id, null))).toBe('not_found');
      expect(code(await share(creator, id, teamId()))).toBe('not_found');
      expect(code(await remove(creator, id))).toBe('not_found');
      expect(await rowOf(id)).toMatchObject({ name: 'Left behind', sharedWithTeamId: teamId() });
      expect(await changesOf(id)).toHaveLength(logged);
    });

    it.each(['team', 'project'] as const)('can be deleted by an owner of the workspace (%s view)', async (of) => {
      const { id, lose } = await sharedBy(of);
      const reader = projectMemberId();
      // Not while the creator can still look after it.
      expect(code(await remove(owner(), id))).toBe('forbidden');
      await lose();
      // Not by anybody else who receives it, and an owner may delete it, not change it.
      expect(code(await remove(reader, id))).toBe('forbidden');
      expect(code(await update(owner(), id, { name: 'zq-taken over' }))).toBe('forbidden');
      expect(code(await share(owner(), id, null))).toBe('forbidden');
      const held = await baseline(reader);

      expect(await remove(owner(), id)).toMatchObject({ status: 'applied' });
      expect(await rowOf(id)).toBeUndefined();
      expect((await changesOf(id)).at(-1)).toMatchObject({ op: 'delete', teamId: teamId(), userId: null });
      expect(viewChanges(await since(reader, held))).toEqual([expect.objectContaining({ id, op: 'delete' })]);
    });

    it('can be deleted by an owner when the creator left the workspace', async () => {
      const { id, creator } = await sharedBy('team');
      await database.db
        .update(workspaceMember)
        .set({ removedAt: new Date() })
        .where(eq(workspaceMember.userId, creator));
      expect(await remove(owner(), id)).toMatchObject({ status: 'applied' });
    });
  });

  describe('the table', () => {
    it('refuses rows the checks forbid, whatever wrote them', async () => {
      const valid = { userId: owner(), workspaceId: workspaceId() };
      const otherTeamId = (await createTeam(database.db, { workspaceId: workspaceId() })).id;
      const bad: Record<string, Parameters<typeof createSavedView>[1]> = {
        'a name of spaces': { ...valid, name: '   ' },
        'a name over 80 characters': { ...valid, name: 'x'.repeat(81) },
        'an unknown scope': { ...valid, scope: 'everyone' as 'team' },
        'an unknown layout': { ...valid, layout: 'table' as 'list' },
        'filters that are not an object': { ...valid, filters: [] as never },
        'a project scope without a project': { ...valid, scope: 'project' },
        'a my issues scope with a project': { ...valid, scope: 'my_issues', projectId: publicProjectId() },
        'a project scope that also names a team': {
          ...valid,
          scope: 'project',
          projectId: publicProjectId(),
          teamId: fixture.team.id,
        },
        'a team scope with a project': { ...valid, scope: 'team', projectId: publicProjectId() },
        'My issues shared with a team': { ...valid, scope: 'my_issues', sharedWithTeamId: fixture.team.id },
        'a team view shared with another team': {
          ...valid,
          scope: 'team',
          teamId: fixture.team.id,
          sharedWithTeamId: otherTeamId,
        },
      };
      for (const [name, row] of Object.entries(bad)) {
        await expect(createSavedView(database.db, row), name).rejects.toThrow();
      }
      await expect(
        createSavedView(database.db, { ...valid, scope: 'team', teamId: fixture.team.id }),
      ).resolves.toBeDefined();
      await expect(
        createSavedView(database.db, {
          ...valid,
          scope: 'team',
          teamId: fixture.team.id,
          sharedWithTeamId: fixture.team.id,
        }),
      ).resolves.toBeDefined();
    });
  });

  describe('saved_view.set_display (#694)', () => {
    const display = { ...DEFAULT_DISPLAY_OPTIONS, group_by: 'assignee', order_by: 'due_date', reverse: true };
    const setDisplay = (userId: string, savedViewId: string, value: unknown) =>
      run(userId, 'saved_view.set_display', { saved_view_id: savedViewId, display: value });

    it('stores the options, delivers them to the owner, clears them with null and writes nothing for no change', async () => {
      const id = await makeView(owner());
      const from = await baseline(owner());
      expect(await setDisplay(owner(), id, display)).toMatchObject({ status: 'applied', result: {} });
      expect((await rowOf(id))?.display).toEqual(display);
      const [delivered] = viewChanges(await since(owner(), from));
      expect(delivered).toMatchObject({ id, op: 'upsert', row: { display } });

      const logged = (await changesOf(id)).length;
      expect(code(await setDisplay(owner(), id, display))).toBe('applied');
      expect(await changesOf(id)).toHaveLength(logged);

      expect(code(await setDisplay(owner(), id, null))).toBe('applied');
      expect((await rowOf(id))?.display).toBeNull();
    });

    it('refuses options the schema does not know, and somebody else’s view', async () => {
      const id = await makeView(owner());
      for (const bad of [
        { ...display, group_by: 'milestone' },
        { ...display, version: 2 },
        { ...display, extra: true },
        { ...display, hidden_columns: ['nope'] },
        { ...display, properties: { mood: true } },
        {},
      ]) {
        expect(code(await setDisplay(owner(), id, bad)), JSON.stringify(bad)).toBe('validation_failed');
      }
      expect(code(await setDisplay(teamMember(), id, display))).toBe('not_found');
      expect((await rowOf(id))?.display).toBeNull();
    });

    it('lets only the creator change a shared view', async () => {
      const id = await makeView(teamMember(), { scope: 'team', team_id: fixture.team.id });
      expect(
        code(await run(teamMember(), 'saved_view.set_sharing', { saved_view_id: id, team_id: fixture.team.id })),
      ).toBe('applied');
      expect(code(await setDisplay(projectMemberId(), id, display))).toBe('forbidden');
      expect((await rowOf(id))?.display).toBeNull();
    });
  });
});
