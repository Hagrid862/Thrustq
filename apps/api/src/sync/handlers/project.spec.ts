import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  mutationRegistry,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import type { Transaction } from '../../database/database.js';
import { change, label, project, projectMember, team, teamMember, workspaceCounter } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, expectNoLeak, type LeakFixture, type LeakViewer } from '../../test/leak.js';

// `project.create` and `project.rename` (#88) through the real endpoints: rows and changes, every rejection, creations
// racing for a prefix or an id, who gets a new private project on pull, and what no contract may offer (D12, D15, D21).

let counter = 0;
const uuid7 = () => `0193f400-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

/** Every property name anywhere in a JSON schema. */
function propertyNames(schema: unknown): Set<string> {
  const names = new Set<string>();
  const walk = (node: unknown) => {
    if (typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties') for (const name of Object.keys(value as object)) names.add(name);
      walk(value);
    }
  };
  walk(schema);
  return names;
}

// A prefix is fixed (D15), a project stays in its team (D12), and the Triage project is public and stays (D21). A new
// mutation or route about projects or teams fails here, to be checked against those three before it is listed.
describe('the project contract', () => {
  const projectAndTeam = (names: readonly string[]) => names.filter((name) => /^(project|team)/.test(name)).sort();
  const expected = [
    'project.archive',
    'project.create',
    'project.rename',
    'project.set_access',
    'project.set_overview',
    'project.unarchive',
    'project_member.add',
    'project_member.remove',
    'project_update.create',
    'project_update.delete',
    'project_update.edit',
    'project_update_comment.create',
    'project_update_comment.delete',
    'project_update_comment.edit',
    'project_update_reaction.add',
    'project_update_reaction.remove',
    'team.create',
    'team.join',
    'team.leave',
    'team.rename',
    'team.set_access',
    'team.set_cycle_options',
    'team.set_cycle_settings',
    'team.set_estimate_scale',
    'team.set_lifecycle_settings',
    'team.set_parent',
    'team.set_sla_rules',
    'team.set_triage',
    'team_member.add',
    'team_member.remove',
    'team_status.create',
    'team_status.delete',
    'team_status.reorder',
    'team_status.update',
  ];
  const takers = (property: string) =>
    mutationRegistry.definitions
      .filter((definition) =>
        propertyNames(z.toJSONSchema(definition.args, { io: 'input', unrepresentable: 'any' })).has(property),
      )
      .map((definition) => definition.name)
      .sort();

  it('has exactly these project and team mutations: none changes a prefix, moves or deletes a project', () => {
    expect(projectAndTeam(mutationRegistry.names)).toEqual(expected);
  });

  it('takes a prefix only to create, and a team only where no project changes team', () => {
    expect(takers('prefix')).toEqual(['project.create', 'team.create']);
    // A document's team is its place (#710), no project's.
    expect(takers('team_id')).toEqual([
      'dashboard.set_sharing',
      'document.create',
      'document.move',
      'document_template.create',
      'issue_template.create',
      'project.create',
      'saved_view.create',
      'saved_view.set_sharing',
      'team.join',
      'team.leave',
      'team.rename',
      'team.set_access',
      'team.set_cycle_options',
      'team.set_cycle_settings',
      'team.set_estimate_scale',
      'team.set_lifecycle_settings',
      'team.set_parent',
      'team.set_sla_rules',
      'team.set_triage',
      'team_member.add',
      'team_member.remove',
      'team_status.create',
      'team_status.reorder',
    ]);
  });

  it('has no route that moves a project, and takes a prefix only where a workspace, team or project is created', () => {
    const document = JSON.parse(readFileSync(new URL('../../../openapi.json', import.meta.url), 'utf8')) as {
      paths: Record<string, Record<string, { requestBody?: unknown }>>;
      components: { schemas: Record<string, unknown> };
    };
    // The dry runs (of an access change, of a member's removal), the list of the projects a token or a session may see
    // (#405), what is planned in a project (#713): its overview, milestones, updates and place in an initiative, and
    // creating one, archiving it and its members. Only creating takes a prefix, and no body names another team for one.
    expect(
      Object.keys(document.paths)
        .filter((path) => /project|prefix|triage/i.test(path))
        .sort(),
    ).toEqual([
      '/api/initiatives/{initiativeId}/projects/{projectId}',
      '/api/project-update-comments/{commentId}',
      '/api/project-updates/{updateId}',
      '/api/project-updates/{updateId}/comments',
      '/api/project-updates/{updateId}/reactions',
      '/api/project-updates/{updateId}/reactions/{emoji}',
      '/api/projects/{projectId}',
      '/api/projects/{projectId}/access-impact',
      '/api/projects/{projectId}/archive',
      '/api/projects/{projectId}/members',
      '/api/projects/{projectId}/members/{userId}',
      '/api/projects/{projectId}/members/{userId}/removal-impact',
      '/api/projects/{projectId}/milestones',
      '/api/projects/{projectId}/updates',
      '/api/workspaces/{workspaceId}/projects',
    ]);
    const resolve = (node: unknown): unknown => {
      const ref = (node as { $ref?: string } | undefined)?.$ref;
      return ref ? document.components.schemas[ref.slice(ref.lastIndexOf('/') + 1)] : node;
    };
    const withPrefix = Object.entries(document.paths).flatMap(([path, operations]) =>
      Object.entries(operations)
        .filter(([, operation]) => {
          const body = operation.requestBody as { content?: Record<string, { schema?: unknown }> } | undefined;
          return propertyNames(resolve(body?.content?.['application/json']?.schema)).has('prefix');
        })
        .map(([method]) => `${method} ${path}`),
    );
    expect(withPrefix.sort()).toEqual([
      'post /api/workspaces',
      'post /api/workspaces/{workspaceId}/projects',
      'post /api/workspaces/{workspaceId}/teams',
    ]);
    const documented = Object.keys(document.components.schemas)
      .filter((name) => name.startsWith('SyncMutationArgs.'))
      .map((name) => name.slice('SyncMutationArgs.'.length));
    expect(projectAndTeam(documented)).toEqual(expected);
  });
});

describe.runIf(hasTestDatabase)('project mutations', () => {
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

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  const teamMemberId = () => fixture.viewers.teamMember.actor.userId;
  const projectMemberId = () => fixture.viewers.projectMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const removedMember = () => fixture.viewers.removedMember.actor.userId;
  const outsider = () => fixture.viewers.outsider.actor.userId;

  const push = (userId: string, name: string, args: Record<string, unknown>) => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    return request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] });
  };

  /** Pushes one mutation, from a client of its own, and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await push(userId, name, args).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const createArgs = (overrides: Record<string, unknown> = {}) => ({
    id: uuid7(),
    team_id: fixture.team.id,
    name: 'Website',
    prefix: 'WEB',
    access: 'public',
    ...overrides,
  });
  const create = (userId: string, overrides: Record<string, unknown> = {}) =>
    run(userId, 'project.create', createArgs(overrides));
  const rename = (userId: string, projectId: string, name: string) =>
    run(userId, 'project.rename', { project_id: projectId, name });

  /** As in `team.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
  const whileLocked = async (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    ...pushes: (() => Promise<MutationResultEntry>)[]
  ) => {
    const running: Promise<MutationResultEntry>[] = [];
    await database.db.transaction(async (tx) => {
      await lock(tx);
      for (const next of pushes) {
        running.push(next());
        await expect
          .poll(async () => {
            const { rows } = await database.db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return rows.length;
          })
          .toBe(running.length);
      }
    });
    return Promise.all(running);
  };
  // With the counter held, the first push stops just before its commit, its rows written and not visible yet.
  const holdCounter = (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())).for('update');

  const projectRow = async (id: string) => (await database.db.select().from(project).where(eq(project.id, id)))[0];
  const membersOf = (projectId: string) =>
    database.db.select().from(projectMember).where(eq(projectMember.projectId, projectId));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const changeCount = async () => (await database.db.select({ seq: change.seq }).from(change)).length;

  describe('project.create', () => {
    it('creates a public project with its change and no members', async () => {
      const id = uuid7();
      const result = await create(owner(), { id, name: '  Website  ', prefix: 'SITE' });
      expect(result).toMatchObject({ status: 'applied', result: {} });
      expect(await projectRow(id)).toMatchObject({
        workspaceId: workspaceId(),
        teamId: fixture.team.id,
        name: 'Website',
        prefix: 'SITE',
        access: 'public',
        archivedAt: null,
        nextIssueNumber: 1,
      });
      expect(await membersOf(id)).toEqual([]);
      expect((await changesOf(id)).map(({ entity, op, projectId }) => ({ entity, op, projectId }))).toEqual([
        { entity: 'project', op: 'upsert', projectId: id },
      ]);
    });

    it('creates a private project with the members given, each with a change; the creator is not added', async () => {
      const id = uuid7();
      const result = await create(owner(), {
        id,
        prefix: 'HALF',
        access: 'private',
        member_ids: [teamMemberId(), projectMemberId()],
      });
      expect(result).toMatchObject({ status: 'applied' });
      expect(await projectRow(id)).toMatchObject({ access: 'private' });
      const members = await membersOf(id);
      expect(members.map((row) => row.userId).sort()).toEqual([teamMemberId(), projectMemberId()].sort());
      for (const row of members) {
        expect((await changesOf(row.id)).map(({ entity, op, projectId }) => ({ entity, op, projectId }))).toEqual([
          { entity: 'project_member', op: 'upsert', projectId: id },
        ]);
      }
    });

    it('is membership_invalid for a member who is not in the team, and writes nothing', async () => {
      // An owner outside the team too: project members are team members (D2); owners see the project without it.
      for (const userId of [nonMember(), owner(), removedMember(), outsider(), uuid7()]) {
        const id = uuid7();
        const before = await changeCount();
        const result = await create(owner(), {
          id,
          prefix: 'MEMB',
          access: 'private',
          member_ids: [teamMemberId(), userId],
        });
        expect(result, userId).toMatchObject({ status: 'rejected', code: 'membership_invalid' });
        expect(await projectRow(id)).toBeUndefined();
        expect(await changeCount()).toBe(before);
      }
    });

    it('is prefix_taken for a prefix used in the workspace, naming who has it, and writes nothing', async () => {
      const web = await createTeam(database.db, { workspaceId: workspaceId(), name: 'Web Platform' });
      const triage = await projectRow(web.defaultProjectId);
      const cases = [
        // A Triage project's prefix reads as its team's (F4's "WEB is already used by Web Platform").
        { prefix: triage?.prefix, name: 'Web Platform' },
        { prefix: fixture.public.project.prefix, name: fixture.public.project.name },
        // A private project's prefix is just as taken (D4).
        { prefix: fixture.private.project.prefix, name: fixture.private.project.name },
      ];
      for (const { prefix, name } of cases) {
        const id = uuid7();
        const before = await changeCount();
        const result = await create(owner(), { id, prefix, access: 'private', member_ids: [teamMemberId()] });
        expect(result, name).toMatchObject({
          status: 'rejected',
          code: 'prefix_taken',
          message: `${prefix} is already used by ${name}`,
        });
        expect(await projectRow(id)).toBeUndefined();
        expect(await changeCount()).toBe(before);
      }
    });

    it('allows a prefix that another workspace uses (D4: unique per workspace)', async () => {
      const elsewhere = await createProject(database.db, { prefix: 'ELSE' });
      expect(elsewhere.workspaceId).not.toBe(workspaceId());
      expect(await create(owner(), { prefix: 'ELSE' })).toMatchObject({ status: 'applied' });
    });

    it('is id_conflict for a project id in use, in this workspace or another', async () => {
      const foreign = await createProject(database.db);
      for (const id of [fixture.public.project.id, foreign.id]) {
        expect(await create(owner(), { id, prefix: 'IDC' })).toMatchObject({
          status: 'rejected',
          code: 'id_conflict',
        });
      }
    });

    it('is forbidden for a member of the team, not_found for anyone who cannot see it, 404 for a non-member', async () => {
      const taken = fixture.public.project.prefix;
      // The role is checked before the rules: a member learns nothing about prefixes or ids.
      for (const userId of [teamMemberId(), projectMemberId()]) {
        expect(await create(userId, { prefix: taken })).toMatchObject({ status: 'rejected', code: 'forbidden' });
      }
      expect(await create(nonMember(), { prefix: taken })).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await create(owner(), { team_id: uuid7() })).toMatchObject({ status: 'rejected', code: 'not_found' });
      const foreign = await createTeam(database.db, { workspaceId: fixture.viewers.outsiderAtHome.actor.workspaceId });
      expect(await create(owner(), { team_id: foreign.id })).toMatchObject({ status: 'rejected', code: 'not_found' });
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'project.create', createArgs({ prefix: 'NOPE' })).expect(404);
      }
      expect(await database.db.select().from(project).where(eq(project.prefix, 'NOPE'))).toEqual([]);
    });

    it('fails validation for a wrong prefix, an empty name or members of a public project', async () => {
      for (const overrides of [
        { prefix: 'web' },
        { prefix: 'W' },
        { prefix: 'TOOLONG' },
        { prefix: 'WEB2' },
        { name: '   ' },
        { access: 'public', member_ids: [] },
      ]) {
        expect(await create(owner(), overrides), JSON.stringify(overrides)).toMatchObject({
          status: 'rejected',
          code: 'validation_failed',
        });
      }
    });

    // Two teams: creations in one team already wait for each other on the team row.
    it('gives one prefix_taken, never an error, to two creations racing for a prefix', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const results = await whileLocked(
        holdCounter,
        () => create(owner(), { prefix: 'RACE' }),
        () => create(owner(), { prefix: 'RACE', team_id: other.id }),
      );
      expect(results[0]).toMatchObject({ status: 'applied' });
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'prefix_taken' });
      expect(await database.db.select().from(project).where(eq(project.prefix, 'RACE'))).toHaveLength(1);

      const together = await Promise.all(
        [fixture.team.id, other.id, fixture.team.id, other.id].map((teamId) =>
          create(owner(), { prefix: 'FOUR', team_id: teamId }),
        ),
      );
      expect(together.map((result) => (result.status === 'rejected' ? result.code : result.status)).sort()).toEqual([
        'applied',
        'prefix_taken',
        'prefix_taken',
        'prefix_taken',
      ]);
    });

    it('gives one id_conflict, never an error, to two creations racing with one project id', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      for (const [second, prefix] of [
        [other.id, 'IDRB'],
        [fixture.team.id, 'IDRD'],
      ] as const) {
        const id = uuid7();
        const results = await whileLocked(
          holdCounter,
          () => create(owner(), { id, prefix: `${prefix}A` }),
          () => create(owner(), { id, prefix, team_id: second }),
        );
        expect(results[0]).toMatchObject({ status: 'applied' });
        expect(results[1]).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      }
    });

    it('gives team.create one id_conflict when two clients race with one team id', async () => {
      const id = uuid7();
      const createTeamWith = (prefix: string) =>
        run(owner(), 'team.create', { id, name: 'Twin', default_project: { id: uuid7(), prefix }, member_ids: [] });
      const results = await whileLocked(
        holdCounter,
        () => createTeamWith('TWINA'),
        () => createTeamWith('TWINB'),
      );
      expect(results[0]).toMatchObject({ status: 'applied' });
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      expect(await database.db.select().from(team).where(eq(team.id, id))).toHaveLength(1);
      expect(await database.db.select().from(project).where(eq(project.teamId, id))).toHaveLength(1);
    });

    it('gives team.create id_conflict for a Triage id that a project.create is taking', async () => {
      const projectId = uuid7();
      const teamId = uuid7();
      const results = await whileLocked(
        holdCounter,
        () => create(owner(), { id: projectId, prefix: 'SHARE' }),
        () =>
          run(owner(), 'team.create', {
            id: teamId,
            name: 'Late',
            default_project: { id: projectId, prefix: 'LATE' },
            member_ids: [],
          }),
      );
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      expect(await database.db.select().from(team).where(eq(team.id, teamId))).toEqual([]);
    });

    describe('while a listed member is being removed from the team', () => {
      async function setup(prefix: string) {
        const web = await createTeam(database.db, { workspaceId: workspaceId() });
        const ana = await createTeamMember(database.db, { teamId: web.id });
        const id = uuid7();
        return {
          web,
          ana: ana.userId,
          id,
          add: () => create(owner(), { id, team_id: web.id, prefix, access: 'private', member_ids: [ana.userId] }),
          remove: () => run(owner(), 'team_member.remove', { team_id: web.id, user_id: ana.userId }),
        };
      }

      it('removes the new membership too when the creation commits first', async () => {
        const s = await setup('ANAA');
        const results = await whileLocked(holdCounter, s.add, s.remove);
        expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
        expect(await membersOf(s.id)).toEqual([]);
        expect(
          await database.db
            .select()
            .from(teamMember)
            .where(and(eq(teamMember.teamId, s.web.id), eq(teamMember.userId, s.ana))),
        ).toEqual([]);
        const deleted = await database.db
          .select()
          .from(change)
          .where(and(eq(change.projectId, s.id), eq(change.entity, 'project_member'), eq(change.op, 'delete')));
        expect(deleted).toHaveLength(1);
      });

      it('is membership_invalid when the removal commits first', async () => {
        const s = await setup('ANAB');
        const results = await whileLocked(holdCounter, s.remove, s.add);
        expect(results[0]).toMatchObject({ status: 'applied' });
        expect(results[1]).toMatchObject({ status: 'rejected', code: 'membership_invalid' });
        expect(await projectRow(s.id)).toBeUndefined();
      });
    });
  });

  describe('a new private project on pull', () => {
    const pull = (
      viewer: LeakViewer,
      cursor: string | null,
      held = { teams: [] as string[], projects: [] as string[] },
    ) =>
      request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, viewer.actor.userId)
        .send({ protocol_version: 1, workspace_id: viewer.actor.workspaceId, cursor, held });
    const answerOf = (body: unknown): Extract<PullResponse, { type: 'changes' }> => {
      const answer = pullResponseSchema.parse(body);
      if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
      return answer;
    };

    /**
     * A private project made by `project.create`, with an issue and a comment, and a second issue moved out of it into
     * the public project: its old ID and the move's reference still name it. Returns the leak fixture with this project
     * as its private one, seen by the owner and by `member_ids` only.
     */
    async function secretProject(prefix: string, memberIds: string[]) {
      const id = uuid7();
      expect(
        await create(owner(), { id, name: `Hush ${prefix}`, prefix, access: 'private', member_ids: memberIds }),
      ).toMatchObject({ status: 'applied' });
      const row = await projectRow(id);
      if (!row) throw new Error('the project was not written');
      const issue = await createIssue(database.db, {
        projectId: id,
        creatorId: owner(),
        title: `Hush issue ${prefix}`,
      });
      const comment = await createComment(database.db, {
        issueId: issue.id,
        authorId: owner(),
        body: `Hush ${prefix}!`,
      });
      const moved = await createIssue(database.db, { projectId: id, creatorId: owner() });
      expect(
        await run(owner(), 'issue.move', { issue_id: moved.id, project_id: fixture.public.project.id }),
      ).toMatchObject({ status: 'applied' });
      const { projectMember: member } = fixture.viewers;
      const seen = memberIds.includes(member.actor.userId);
      const secret: LeakFixture = {
        ...fixture,
        private: { project: row, issue, comment },
        viewers: { ...fixture.viewers, projectMember: { ...member, sees: { public: true, private: seen } } },
      };
      return { id, secret, moved };
    }

    it('reaches only the owners while it has no members, rows that name it included', async () => {
      const { teamMember: other, owner: boss } = fixture.viewers;
      const before = answerOf((await pull(other, null).expect(200)).body);
      const held = { teams: before.bootstrap.teams, projects: before.bootstrap.projects };
      const { id, secret, moved } = await secretProject('HUSHA', []);

      await expectNoLeak(secret, (viewer) => pull(viewer, null), { targets: ['private'] });

      const next = answerOf((await pull(other, before.cursor, held).expect(200)).body);
      expect(next.bootstrap.projects).toEqual([]);
      const text = JSON.stringify(next);
      expect(text).toContain(moved.id);
      for (const marker of [id, 'HUSHA', 'Hush ']) expect(text).not.toContain(marker);

      const seen = answerOf((await pull(boss, null).expect(200)).body);
      expect(seen.bootstrap.projects).toContain(id);
      expect(seen.changes.some((entry) => entry.entity === 'project' && entry.id === id)).toBe(true);
    });

    it('reaches the members it was created with, and nobody else', async () => {
      const { projectMember: member } = fixture.viewers;
      const before = answerOf((await pull(member, null).expect(200)).body);
      const held = { teams: before.bootstrap.teams, projects: before.bootstrap.projects };
      const { id, secret } = await secretProject('HUSHB', [projectMemberId()]);

      await expectNoLeak(secret, (viewer) => pull(viewer, null), { targets: ['private'] });

      const next = answerOf((await pull(member, before.cursor, held).expect(200)).body);
      expect(next.bootstrap.projects).toEqual([id]);
      expect(next.changes.some((entry) => entry.entity === 'project' && entry.id === id)).toBe(true);
    });
  });

  describe('project.rename', () => {
    it('renames with a change; the same name is a no-op; the prefix stays', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      expect(await rename(owner(), target.id, 'Mobile')).toMatchObject({ status: 'applied', result: {} });
      expect(await projectRow(target.id)).toMatchObject({
        name: 'Mobile',
        prefix: target.prefix,
        teamId: target.teamId,
        access: target.access,
      });
      expect((await changesOf(target.id)).map(({ entity, op, projectId }) => ({ entity, op, projectId }))).toEqual([
        { entity: 'project', op: 'upsert', projectId: target.id },
      ]);
      const before = await projectRow(target.id);
      for (const name of ['Mobile', '  Mobile ']) {
        expect(await rename(owner(), target.id, name)).toMatchObject({ status: 'applied', result: {} });
      }
      expect(await changesOf(target.id)).toHaveLength(1);
      expect(await projectRow(target.id)).toEqual(before);
    });

    it('renames the Triage project, which stays the team’s and public (D21)', async () => {
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const triage = await projectRow(web.defaultProjectId);
      expect(await rename(owner(), web.defaultProjectId, 'Inbox')).toMatchObject({ status: 'applied' });
      expect(await projectRow(web.defaultProjectId)).toMatchObject({
        name: 'Inbox',
        prefix: triage?.prefix,
        access: 'public',
      });
      const [after] = await database.db.select().from(team).where(eq(team.id, web.id));
      expect(after?.defaultProjectId).toBe(web.defaultProjectId);
    });

    it('takes a name only: no prefix, team or access', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      for (const extra of [{ prefix: 'NEW' }, { team_id: fixture.team.id }, { access: 'private' }]) {
        const result = await run(owner(), 'project.rename', { project_id: target.id, name: 'X', ...extra });
        expect(result, JSON.stringify(extra)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
      }
      expect(await projectRow(target.id)).toEqual(target);
    });

    it('is forbidden for who sees the project, not_found for who does not, 404 for a non-member', async () => {
      const { public: open, private: closed } = fixture;
      for (const userId of [teamMemberId(), projectMemberId()]) {
        expect(await rename(userId, open.project.id, 'X')).toMatchObject({ status: 'rejected', code: 'forbidden' });
      }
      expect(await rename(projectMemberId(), closed.project.id, 'X')).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await rename(teamMemberId(), closed.project.id, 'X')).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      const outside = await createWorkspaceMember(database.db, { workspaceId: workspaceId() });
      expect(await rename(outside.userId, open.project.id, 'X')).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      const foreign = await createProject(database.db);
      for (const projectId of [uuid7(), foreign.id]) {
        expect(await rename(owner(), projectId, 'X')).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'project.rename', { project_id: open.project.id, name: 'X' }).expect(404);
      }
      for (const untouched of [open.project, closed.project, foreign]) {
        expect((await projectRow(untouched.id))?.name).toBe(untouched.name);
      }
    });
  });

  describe('project.archive', () => {
    const archive = (userId: string, projectId: string) => run(userId, 'project.archive', { project_id: projectId });
    const pullAll = (userId: string) =>
      request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({ protocol_version: 1, workspace_id: workspaceId(), cursor: null, held: { teams: [], projects: [] } });

    it('comes after a change of an issue that had already passed the check', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const { id: issueId } = await createIssue(database.db, { projectId: target.id, creatorId: owner() });
      const group = await createLabel(database.db, { workspaceId: workspaceId(), isGroup: true });
      const child = await createLabel(database.db, { workspaceId: workspaceId(), parentId: group.id });
      const waiting = async () => {
        const { rows } = await database.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows.length;
      };
      let adding: ReturnType<typeof run> | undefined;
      let archiving: ReturnType<typeof run> | undefined;
      let archived = false;
      await database.db.transaction(async (tx) => {
        // The group is locked after the archived check: the label waits here with the check behind it.
        await tx.select().from(label).where(eq(label.id, group.id)).for('update');
        adding = run(owner(), 'issue.add_label', { issue_id: issueId, label_id: child.id });
        await expect.poll(waiting).toBe(1);
        archiving = archive(owner(), target.id).finally(() => {
          archived = true;
        });
        await expect.poll(async () => archived || (await waiting()) === 2).toBe(true);
      });
      expect(await adding).toMatchObject({ status: 'applied' });
      expect(await archiving).toMatchObject({ status: 'applied' });
      const written = await database.db
        .select({ entity: change.entity })
        .from(change)
        .where(eq(change.projectId, target.id))
        .orderBy(asc(change.seq));
      expect(written.map((row) => row.entity)).toEqual(['issue_label', 'activity_event', 'project']);
    });

    it('sets archived_at with one change; archiving again is a no-op that keeps the first time', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      expect(await archive(owner(), target.id)).toMatchObject({ status: 'applied', result: {} });
      const archived = await projectRow(target.id);
      expect(archived?.archivedAt).toBeInstanceOf(Date);
      expect(archived).toMatchObject({
        name: target.name,
        prefix: target.prefix,
        teamId: target.teamId,
        access: target.access,
      });
      expect((await changesOf(target.id)).map(({ entity, op, projectId }) => ({ entity, op, projectId }))).toEqual([
        { entity: 'project', op: 'upsert', projectId: target.id },
      ]);
      expect(await archive(owner(), target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await changesOf(target.id)).toHaveLength(1);
      expect((await projectRow(target.id))?.archivedAt).toEqual(archived?.archivedAt);
    });

    it('archives a private project too, and takes a project id only', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const extra = await run(owner(), 'project.archive', { project_id: target.id, access: 'public' });
      expect(extra).toMatchObject({ status: 'rejected', code: 'validation_failed' });
      expect((await projectRow(target.id))?.archivedAt).toBeNull();
      expect(await archive(owner(), target.id)).toMatchObject({ status: 'applied' });
      expect((await projectRow(target.id))?.archivedAt).not.toBeNull();
    });

    it('refuses the Triage project of a team with triage_project, and writes nothing', async () => {
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const before = await changeCount();
      expect(await archive(owner(), web.defaultProjectId)).toMatchObject({
        status: 'rejected',
        code: 'triage_project',
      });
      expect((await projectRow(web.defaultProjectId))?.archivedAt).toBeNull();
      expect(await changeCount()).toBe(before);
    });

    it('is forbidden for a member who sees the project, not_found for who does not, 404 for a non-member', async () => {
      const { public: open, private: closed } = fixture;
      for (const userId of [teamMemberId(), projectMemberId()]) {
        expect(await archive(userId, open.project.id)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      }
      expect(await archive(projectMemberId(), closed.project.id)).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await archive(teamMemberId(), closed.project.id)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      const foreign = await createProject(database.db);
      for (const projectId of [uuid7(), foreign.id]) {
        expect(await archive(owner(), projectId)).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'project.archive', { project_id: open.project.id }).expect(404);
      }
      for (const untouched of [open.project, closed.project, foreign]) {
        expect((await projectRow(untouched.id))?.archivedAt).toBeNull();
      }
    });

    it('freezes the issues, keeps them readable and pulled, and a move into the project is archived', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const inside = await createIssue(database.db, { projectId: target.id, creatorId: owner(), title: 'Stays' });
      const outside = await createIssue(database.db, { projectId: fixture.public.project.id, creatorId: owner() });
      expect(await archive(owner(), target.id)).toMatchObject({ status: 'applied' });

      const edit = await run(owner(), 'issue.set_title', { issue_id: inside.id, title: 'Changed' });
      expect(edit).toMatchObject({ status: 'rejected', code: 'archived' });
      const comment = await run(owner(), 'comment.create', { id: uuid7(), issue_id: inside.id, body: 'Hi' });
      expect(comment).toMatchObject({ status: 'rejected', code: 'archived' });
      const moveIn = await run(owner(), 'issue.move', { issue_id: outside.id, project_id: target.id });
      expect(moveIn).toMatchObject({ status: 'rejected', code: 'archived' });

      // Still on pull for everyone who sees the project: the project row says archived, the issue is there.
      const answer = pullResponseSchema.parse((await pullAll(teamMemberId()).expect(200)).body);
      if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
      const rows = answer.changes.flatMap((entry) => (entry.op === 'upsert' ? [entry] : []));
      const projectEntry = rows.find((entry) => entry.entity === 'project' && entry.id === target.id);
      expect(projectEntry?.row).toMatchObject({ id: target.id, archived_at: expect.any(String) });
      expect(rows.find((entry) => entry.entity === 'issue' && entry.id === inside.id)?.row).toMatchObject({
        title: 'Stays',
      });
    });
  });
});
