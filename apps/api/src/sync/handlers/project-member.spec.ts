import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  projectMemberRemovalImpactSchema,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import type { Transaction } from '../../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  change,
  comment,
  issue,
  issueAlias,
  projectMember,
  teamMember,
  workspaceCounter,
  workspaceMember,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
} from '../../test/factories.js';
import { createLeakFixture, expectNoLeak, type LeakFixture, type LeakViewer } from '../../test/leak.js';

// `project_member.add` and `project_member.remove` (#175) through the real endpoints: rows and changes, D9, every
// rejection, the races with team and workspace removals and moves, and what each person's next pull holds.

let counter = 0;
const uuid7 = () => `0193f500-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Changes = Extract<PullResponse, { type: 'changes' }>;
interface Held {
  readonly cursor: string | null;
  readonly held: { teams: string[]; projects: string[] };
}
const nothingHeld: Held = { cursor: null, held: { teams: [], projects: [] } };

describe.runIf(hasTestDatabase)('project member mutations', () => {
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

  const add = (userId: string, projectId: string, memberId: string) =>
    run(userId, 'project_member.add', { project_id: projectId, user_id: memberId });
  const remove = (userId: string, projectId: string, memberId: string) =>
    run(userId, 'project_member.remove', { project_id: projectId, user_id: memberId });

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

  const privateProject = () => createProject(database.db, { teamId: fixture.team.id, access: 'private' });
  const inTeam = async (teamId = fixture.team.id) => (await createTeamMember(database.db, { teamId })).userId;
  // With a creator named, `createIssue` adds no person to the project.
  const issueIn = (projectId: string, values: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId, creatorId: owner(), ...values });
  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const membersOf = (projectId: string) =>
    database.db.select().from(projectMember).where(eq(projectMember.projectId, projectId));
  const memberIdsOf = async (projectId: string) => (await membersOf(projectId)).map((row) => row.userId);
  const markersOf = (issueId: string) =>
    database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId));
  const unassignmentsOf = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'assignee_changed')));
  const changesOf = async (entityId: string) =>
    (await database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq))).map(
      ({ entity, op, projectId }) => ({ entity, op, projectId }),
    );
  const changeCount = async () => (await database.db.select({ seq: change.seq }).from(change)).length;

  describe('project_member.add', () => {
    it('adds a team member with its change; adding them again changes nothing', async () => {
      const target = await privateProject();
      const ana = await inTeam();

      expect(await add(owner(), target.id, ana)).toMatchObject({ status: 'applied', result: {} });
      const [row] = await membersOf(target.id);
      expect(row).toMatchObject({ userId: ana });
      expect(await changesOf(row?.id ?? '')).toEqual([
        { entity: 'project_member', op: 'upsert', projectId: target.id },
      ]);

      const before = await changeCount();
      expect(await add(owner(), target.id, ana)).toMatchObject({ status: 'applied', result: {} });
      expect(await membersOf(target.id)).toEqual([row]);
      expect(await changeCount()).toBe(before);
    });

    it('is membership_invalid for someone who is not in the team, and writes nothing', async () => {
      const target = await privateProject();
      const elsewhere = await createTeam(database.db, { workspaceId: workspaceId() });
      const before = await changeCount();
      // An owner outside the team too (D2: owners need no membership), and a former member still listed in the team.
      for (const userId of [nonMember(), await inTeam(elsewhere.id), owner(), removedMember(), outsider(), uuid7()]) {
        expect(await add(owner(), target.id, userId), userId).toMatchObject({
          status: 'rejected',
          code: 'membership_invalid',
        });
      }
      expect(await membersOf(target.id)).toEqual([]);
      expect(await changeCount()).toBe(before);
    });
  });

  describe('both mutations', () => {
    it('are membership_invalid on a public project, the Triage project too (D20, D21)', async () => {
      const before = await changeCount();
      for (const projectId of [fixture.public.project.id, fixture.team.defaultProjectId]) {
        for (const mutate of [add, remove]) {
          expect(await mutate(owner(), projectId, teamMemberId())).toMatchObject({
            status: 'rejected',
            code: 'membership_invalid',
            message: 'The project is public',
          });
        }
        expect(await membersOf(projectId)).toEqual([]);
      }
      expect(await changeCount()).toBe(before);
    });

    it('cannot be called by a member: forbidden if they see the project, not_found if not, 404 outside', async () => {
      const closed = fixture.private.project;
      const open = fixture.public.project;
      const victim = (await createProjectMember(database.db, { projectId: closed.id })).userId;
      const candidate = await inTeam();
      const foreign = await createProject(database.db, { access: 'private' });
      const membersBefore = (await memberIdsOf(closed.id)).sort();
      const before = await changeCount();

      for (const [name, memberId] of [
        ['project_member.add', candidate],
        ['project_member.remove', victim],
      ] as const) {
        const as = (userId: string, projectId: string, user = memberId) =>
          run(userId, name, { project_id: projectId, user_id: user });
        const rejected = (code: string) => ({ status: 'rejected', code });

        expect(await as(projectMemberId(), closed.id), name).toMatchObject(rejected('forbidden'));
        expect(await as(teamMemberId(), open.id), name).toMatchObject(rejected('forbidden'));
        expect(await as(teamMemberId(), closed.id), name).toMatchObject(rejected('not_found'));
        // Naming themselves gets nobody in.
        expect(await as(teamMemberId(), closed.id, teamMemberId()), name).toMatchObject(rejected('not_found'));
        expect(await as(nonMember(), closed.id), name).toMatchObject(rejected('not_found'));
        for (const projectId of [uuid7(), foreign.id]) {
          expect(await as(owner(), projectId), name).toMatchObject(rejected('not_found'));
        }
        for (const userId of [removedMember(), outsider()]) {
          await push(userId, name, { project_id: closed.id, user_id: memberId }).expect(404);
        }
      }
      expect((await memberIdsOf(closed.id)).sort()).toEqual(membersBefore);
      expect(await changeCount()).toBe(before);
    });

    it('take a project and a person only', async () => {
      const target = await privateProject();
      for (const mutate of ['project_member.add', 'project_member.remove']) {
        for (const args of [
          { project_id: target.id },
          { project_id: target.id, user_id: 'someone' },
          { project_id: target.id, user_id: teamMemberId(), role: 'owner' },
        ]) {
          expect(await run(owner(), mutate, args), JSON.stringify(args)).toMatchObject({
            status: 'rejected',
            code: 'validation_failed',
          });
        }
      }
    });
  });

  describe('project_member.remove', () => {
    it('clears each of their assignments there with an Activity entry and its marker, and nothing else (D9)', async () => {
      const target = await privateProject();
      const ana = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const ben = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const assigned = [
        await issueIn(target.id, { assigneeId: ana }),
        await issueIn(target.id, { assigneeId: ana, status: 'done' }),
      ];
      const bens = await issueIn(target.id, { assigneeId: ben });
      const open = await issueIn(fixture.public.project.id, { assigneeId: ana });
      const said = await createComment(database.db, { issueId: assigned[0]?.id ?? '', authorId: ana });
      const markers = (await Promise.all(assigned.map((row) => markersOf(row.id)))).flat();
      expect(markers).toHaveLength(2);

      expect(await remove(owner(), target.id, ana)).toMatchObject({ status: 'applied', result: {} });

      expect(await memberIdsOf(target.id)).toEqual([ben]);
      for (const { id } of assigned) {
        expect((await issueRow(id))?.assigneeId).toBeNull();
        expect(await markersOf(id)).toEqual([]);
        const events = await unassignmentsOf(id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ actorId: owner(), data: { from: ana, to: null, reason: 'lost_access' } });
        expect(await changesOf(id)).toEqual([{ entity: 'issue', op: 'upsert', projectId: target.id }]);
        expect(await changesOf(events[0]?.id ?? '')).toHaveLength(1);
      }
      for (const marker of markers) {
        expect(await changesOf(marker.id)).toEqual([
          { entity: 'assignment_marker', op: 'delete', projectId: target.id },
        ]);
      }
      expect((await issueRow(bens.id))?.assigneeId).toBe(ben);
      expect((await issueRow(open.id))?.assigneeId).toBe(ana);
      expect(await markersOf(open.id)).toHaveLength(1);
      expect(await database.db.select().from(comment).where(eq(comment.id, said.id))).toHaveLength(1);

      const before = await changeCount();
      expect(await remove(owner(), target.id, ana)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(before);
    });

    it('unassigns nothing from an owner, who keeps seeing the project', async () => {
      // A team of its own: the owner joins it, and stays outside the fixture's team for the other tests.
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const target = await createProject(database.db, { teamId: web.id, access: 'private' });
      await createTeamMember(database.db, { teamId: web.id, userId: owner() });
      await createProjectMember(database.db, { projectId: target.id, userId: owner() });
      const mine = await issueIn(target.id, { assigneeId: owner() });

      expect(await remove(owner(), target.id, owner())).toMatchObject({ status: 'applied' });
      expect(await membersOf(target.id)).toEqual([]);
      expect((await issueRow(mine.id))?.assigneeId).toBe(owner());
      expect(await unassignmentsOf(mine.id)).toEqual([]);
    });

    // A sub-issue can be older than its parent, so the move and the removal must take the two in the same order.
    it('does not deadlock with a move that takes their parent issue out of the project', async () => {
      const target = await privateProject();
      const ana = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const child = await issueIn(target.id, { assigneeId: ana });
      const parent = await issueIn(target.id, { assigneeId: ana });
      await database.db.update(issue).set({ parentId: parent.id }).where(eq(issue.id, child.id));
      expect(child.id < parent.id).toBe(true);

      const results = await whileLocked(
        (tx) => tx.select().from(issue).where(eq(issue.id, parent.id)).for('update'),
        () => run(owner(), 'issue.move', { issue_id: parent.id, project_id: fixture.public.project.id }),
        () => remove(owner(), target.id, ana),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      // The moved issue is in a project they see; the sub-issue stayed behind.
      expect(await issueRow(parent.id)).toMatchObject({ projectId: fixture.public.project.id, assigneeId: ana });
      expect(await issueRow(child.id)).toMatchObject({ parentId: null, assigneeId: null });
    });
  });

  describe('GET /api/projects/:projectId/members/:userId/removal-impact', () => {
    const impact = (userId: string, projectId: string, memberId: string) =>
      request(app.getHttpServer())
        .get(`/api/projects/${projectId}/members/${memberId}/removal-impact`)
        .set(TEST_USER_HEADER, userId);
    const unassigned = async (projectId: string, memberId: string) =>
      projectMemberRemovalImpactSchema.parse((await impact(owner(), projectId, memberId).expect(200)).body)
        .unassignedIssues;

    it('counts what the removal then unassigns, and changes nothing itself', async () => {
      const target = await privateProject();
      const ana = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const ben = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const assigned = [
        await issueIn(target.id, { assigneeId: ana }),
        await issueIn(target.id, { assigneeId: ana, status: 'done' }),
        await issueIn(target.id, { assigneeId: ana, status: 'canceled' }),
      ];
      await issueIn(target.id, { assigneeId: ben });
      await issueIn(target.id);
      await issueIn(fixture.public.project.id, { assigneeId: ana });
      const before = await changeCount();

      const said = await unassigned(target.id, ana);

      // A dry run: no row, marker, Activity entry or change was written.
      expect(await changeCount()).toBe(before);
      expect((await memberIdsOf(target.id)).sort()).toEqual([ana, ben].sort());
      for (const { id } of assigned) {
        expect((await issueRow(id))?.assigneeId).toBe(ana);
        expect(await markersOf(id)).toHaveLength(1);
        expect(await unassignmentsOf(id)).toEqual([]);
      }

      expect(await remove(owner(), target.id, ana)).toMatchObject({ status: 'applied' });
      const done = (await Promise.all(assigned.map(({ id }) => unassignmentsOf(id)))).flat();
      expect(said).toBe(3);
      expect(done).toHaveLength(said);
      // Asked again after the removal, there is nothing left to say, and Ben's count is his own.
      expect(await unassigned(target.id, ana)).toBe(0);
      expect(await unassigned(target.id, ben)).toBe(1);
    });

    it('counts nothing for someone who is not a member, and nothing for an owner, who keeps seeing the project', async () => {
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const target = await createProject(database.db, { teamId: web.id, access: 'private' });
      await createTeamMember(database.db, { teamId: web.id, userId: owner() });
      await createProjectMember(database.db, { projectId: target.id, userId: owner() });
      await issueIn(target.id, { assigneeId: owner() });
      const stranger = await inTeam(web.id);

      expect(await unassigned(target.id, owner())).toBe(0);
      expect(await unassigned(target.id, stranger)).toBe(0);
      expect(await unassigned(target.id, uuid7())).toBe(0);
    });

    it('answers owners only: 403 for a member who sees the project, 404 for anyone who does not', async () => {
      const target = await privateProject();
      const victim = (await createProjectMember(database.db, { projectId: target.id })).userId;
      const foreign = await createProject(database.db, { access: 'private' });
      const closed = fixture.private.project;
      const inside = (await createProjectMember(database.db, { projectId: closed.id })).userId;

      await impact(owner(), target.id, victim).expect(200);
      await impact(projectMemberId(), closed.id, inside).expect(403);
      for (const userId of [teamMemberId(), nonMember()]) {
        const response = await impact(userId, closed.id, inside).expect(404);
        expect(response.body.code).toBe('not_found');
      }
      for (const userId of [removedMember(), outsider()]) await impact(userId, closed.id, inside).expect(404);
      await impact(owner(), uuid7(), victim).expect(404);
      await impact(owner(), foreign.id, victim).expect(404);
      await impact(owner(), 'not-a-uuid', victim).expect(400);
      await impact(owner(), target.id, 'someone').expect(400);
    });

    it('is a conflict on a public project, the Triage project too, which has no member list (D20, D21)', async () => {
      for (const projectId of [fixture.public.project.id, fixture.team.defaultProjectId]) {
        await impact(owner(), projectId, teamMemberId()).expect(409);
      }
    });

    it('needs a session', async () => {
      const target = await privateProject();
      await request(app.getHttpServer())
        .get(`/api/projects/${target.id}/members/${teamMemberId()}/removal-impact`)
        .expect(401);
    });
  });

  describe('project_member.add while the person is being removed', () => {
    async function setup() {
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const target = await createProject(database.db, { teamId: web.id, access: 'private' });
      const ana = await inTeam(web.id);
      return {
        target,
        ana,
        add: () => add(owner(), target.id, ana),
        removeFromTeam: () => run(owner(), 'team_member.remove', { team_id: web.id, user_id: ana }),
        teamRows: () =>
          database.db
            .select()
            .from(teamMember)
            .where(and(eq(teamMember.teamId, web.id), eq(teamMember.userId, ana))),
      };
    }

    it('from the team: the removal takes the new membership too when the add commits first', async () => {
      const s = await setup();
      const results = await whileLocked(holdCounter, s.add, s.removeFromTeam);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await s.teamRows()).toEqual([]);
      expect(await membersOf(s.target.id)).toEqual([]);
      const written = await database.db
        .select()
        .from(change)
        .where(and(eq(change.projectId, s.target.id), eq(change.entity, 'project_member')))
        .orderBy(asc(change.seq));
      expect(written.map((row) => row.op)).toEqual(['upsert', 'delete']);
    });

    it('from the team: the add is membership_invalid when the removal commits first', async () => {
      const s = await setup();
      const results = await whileLocked(holdCounter, s.removeFromTeam, s.add);
      expect(results[0]).toMatchObject({ status: 'applied' });
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'membership_invalid' });
      expect(await s.teamRows()).toEqual([]);
      expect(await membersOf(s.target.id)).toEqual([]);
    });

    // `workspace_member.remove` has no handler yet: the update stands in for it. The add locks the membership it
    // checks, so it waits and then sees the removal.
    it('from the workspace: the add waits for the removal and is membership_invalid', async () => {
      const s = await setup();
      const [result] = await whileLocked(
        (tx) =>
          tx
            .update(workspaceMember)
            .set({ removedAt: new Date() })
            .where(and(eq(workspaceMember.workspaceId, workspaceId()), eq(workspaceMember.userId, s.ana))),
        s.add,
      );
      expect(result).toMatchObject({ status: 'rejected', code: 'membership_invalid' });
      expect(await membersOf(s.target.id)).toEqual([]);
    });
  });

  // Every test here pulls as each viewer several times over: past the 5 s default on a busy CI runner.
  describe('on the next pull', { timeout: 30_000 }, () => {
    const pull = (viewer: LeakViewer, from: Held = nothingHeld) =>
      request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, viewer.actor.userId)
        .send({ protocol_version: 1, workspace_id: viewer.actor.workspaceId, ...from });
    const answerOf = (body: unknown): Changes => {
      const answer = pullResponseSchema.parse(body);
      if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
      return answer;
    };
    /** What a client holds after applying the answer to a first sync. */
    const heldAfter = (answer: Changes): Held => ({
      cursor: answer.cursor,
      held: { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects },
    });
    /** A first sync of every viewer who gets one, by name. */
    const syncAll = async (viewers: LeakFixture['viewers']) => {
      const held = new Map<string, Held>();
      for (const viewer of Object.values(viewers)) {
        const response = await pull(viewer);
        if (response.status === 200) held.set(viewer.name, heldAfter(answerOf(response.body)));
      }
      return held;
    };
    const idsOf = (answer: Changes, entity: string) =>
      answer.changes.filter((entry) => entry.entity === entity).map((entry) => entry.id);

    /**
     * A private project with an issue and a comment, and a second issue moved out of it into the public project: its
     * old ID and the move's reference still name it. Returns the leak fixture with this as its private project, and in
     * the project member's place a team member who isn't in it yet.
     */
    async function secretProject() {
      const target = await privateProject();
      const hidden = await createIssue(database.db, {
        projectId: target.id,
        creatorId: owner(),
        title: `Hush ${target.prefix}`,
      });
      const said = await createComment(database.db, {
        issueId: hidden.id,
        authorId: owner(),
        body: `Psst ${target.prefix}`,
      });
      const moved = await issueIn(target.id);
      expect(
        await run(owner(), 'issue.move', { issue_id: moved.id, project_id: fixture.public.project.id }),
      ).toMatchObject({ status: 'applied' });
      const [oldAlias] = await database.db
        .select()
        .from(issueAlias)
        .where(and(eq(issueAlias.issueId, moved.id), eq(issueAlias.projectId, target.id)));
      const [fromRef] = await database.db
        .select()
        .from(activityEventRef)
        .where(and(eq(activityEventRef.projectId, target.id), eq(activityEventRef.side, 'from')));
      if (!oldAlias || !fromRef) throw new Error('the move left no reference');

      const ana: LeakViewer = {
        name: 'the person being added',
        actor: { userId: await inTeam(), workspaceId: workspaceId() },
        sees: { public: true, private: false },
      };
      const viewers = (sees: boolean) => ({
        ...fixture.viewers,
        projectMember: { ...ana, sees: { public: true, private: sees } },
      });
      const secret = (sees: boolean): LeakFixture => ({
        ...fixture,
        private: { project: target, issue: hidden, comment: said },
        viewers: viewers(sees),
      });
      return { target, hidden, said, moved, oldAlias, fromRef, ana, viewers, secret };
    }

    it('bootstraps the project for the person added, rows and references, and shows it to nobody else', async () => {
      const s = await secretProject();
      const held = await syncAll(s.viewers(false));
      await expectNoLeak(s.secret(false), (viewer) => pull(viewer), { targets: [] });

      expect(await add(owner(), s.target.id, s.ana.actor.userId)).toMatchObject({ status: 'applied' });

      const response = await pull(s.ana, held.get(s.ana.name)).expect(200);
      const answer = answerOf(response.body);
      expect(answer.bootstrap).toMatchObject({ projects: [s.target.id], teams: [] });
      expect(answer.purge).toEqual({ projects: [], teams: [] });
      expect(idsOf(answer, 'project')).toEqual([s.target.id]);
      expect(idsOf(answer, 'project_member')).toEqual((await membersOf(s.target.id)).map((row) => row.id));
      expect(idsOf(answer, 'issue')).toEqual([s.hidden.id]);
      expect(idsOf(answer, 'comment')).toEqual([s.said.id]);
      expect(idsOf(answer, 'issue_alias')).toContain(s.oldAlias.id);
      expect(idsOf(answer, 'activity_event_ref')).toContain(s.fromRef.id);
      expect(idsOf(answer, 'activity_event').length).toBeGreaterThan(0);

      await expectNoLeak(s.secret(true), (viewer) => pull(viewer, held.get(viewer.name)), { targets: ['private'] });
      await expectNoLeak(s.secret(true), (viewer) => pull(viewer), { targets: ['private'] });
    });

    it('purges it for the person removed, who then finds nothing there, and shows nobody else more', async () => {
      const s = await secretProject();
      const anaId = s.ana.actor.userId;
      expect(await add(owner(), s.target.id, anaId)).toMatchObject({ status: 'applied' });
      await database.db.update(issue).set({ assigneeId: anaId }).where(eq(issue.id, s.hidden.id));
      const held = await syncAll(s.viewers(true));

      expect(await remove(owner(), s.target.id, anaId)).toMatchObject({ status: 'applied' });

      await expectNoLeak(
        s.secret(false),
        async (viewer) => {
          const response = await pull(viewer, held.get(viewer.name));
          if (viewer.actor.userId !== anaId) return response;
          const answer = answerOf(response.body);
          expect(answer.purge).toEqual({ projects: [s.target.id], teams: [] });
          expect(answer.changes).toEqual([]);
          // The purge list is the one place that names the project they lost.
          return { status: response.status, body: { ...answer, purge: undefined } };
        },
        { targets: [] },
      );
      // The owner gets the unassignment.
      const owners = answerOf((await pull(fixture.viewers.owner, held.get('owner')).expect(200)).body);
      expect(idsOf(owners, 'issue')).toEqual([s.hidden.id]);

      // A direct URL afterwards: a fresh copy has none of it, and its rows are not found.
      await expectNoLeak(s.secret(false), (viewer) => pull(viewer), { targets: [] });
      expect(await run(anaId, 'issue.set_title', { issue_id: s.hidden.id, title: 'Mine' })).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await run(anaId, 'project.rename', { project_id: s.target.id, name: 'Mine' })).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
    });
  });
});
