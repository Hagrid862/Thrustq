import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
  teamMemberRemovalImpactSchema,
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
  assignmentMarker,
  change,
  issue,
  project,
  projectMember,
  team,
  teamMember,
  workspaceCounter,
  workspaceMember,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The team mutations (#87: `team.create`, `team.rename`, `team_member.add`, `team_member.remove`) and the dry run of a
// removal, through the real endpoints: rows, changes, D9 with its Activity, every rejection, the race with a move,
// and the purge on the removed person's next pull.

let counter = 0;
const uuid7 = () => `0193f300-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('team mutations', () => {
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

  /** Pushes one mutation and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await push(userId, name, args).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const impact = (userId: string, teamId: string, memberId: string) =>
    request(app.getHttpServer())
      .get(`/api/teams/${teamId}/members/${memberId}/removal-impact`)
      .set(TEST_USER_HEADER, userId);

  /** As in `mutations.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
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
  const holdCounter = (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())).for('update');

  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const changeCount = async () => (await database.db.select({ seq: change.seq }).from(change)).length;
  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const lostAccessEvents = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'assignee_changed')));
  const membership = async (teamId: string, userId: string) =>
    (
      await database.db
        .select()
        .from(teamMember)
        .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)))
    )[0];

  describe('team.create', () => {
    const create = (userId: string, overrides: Record<string, unknown> = {}) => {
      const args = { id: uuid7(), name: 'Web', default_project: { id: uuid7(), prefix: 'WEB' }, member_ids: [] };
      return run(userId, 'team.create', { ...args, ...overrides });
    };

    it('creates the team, its public Triage project and its members, with their changes', async () => {
      const id = uuid7();
      const projectId = uuid7();
      const result = await create(owner(), {
        id,
        name: 'Web Platform',
        default_project: { id: projectId, prefix: 'WEBP' },
        member_ids: [teamMemberId(), nonMember()],
      });
      expect(result).toMatchObject({ status: 'applied', result: {} });

      const [created] = await database.db.select().from(team).where(eq(team.id, id));
      expect(created).toMatchObject({ workspaceId: workspaceId(), name: 'Web Platform', defaultProjectId: projectId });
      const [triage] = await database.db.select().from(project).where(eq(project.id, projectId));
      expect(triage).toMatchObject({ teamId: id, name: 'Triage', prefix: 'WEBP', access: 'public', archivedAt: null });
      const members = await database.db.select().from(teamMember).where(eq(teamMember.teamId, id));
      expect(members.map((row) => row.userId).sort()).toEqual([teamMemberId(), nonMember()].sort());
      // The creator doesn't become a member (F4).
      expect(members.some((row) => row.userId === owner())).toBe(false);

      expect((await changesOf(id)).map(({ entity, teamId }) => ({ entity, teamId }))).toEqual([
        { entity: 'team', teamId: id },
      ]);
      expect((await changesOf(projectId)).map(({ entity, projectId: scope }) => ({ entity, scope }))).toEqual([
        { entity: 'project', scope: projectId },
      ]);
      for (const row of members) expect(await changesOf(row.id)).toHaveLength(1);
    });

    it('is prefix_taken for a prefix used in the workspace, and writes nothing', async () => {
      const id = uuid7();
      const before = await changeCount();
      const result = await create(owner(), {
        id,
        default_project: { id: uuid7(), prefix: fixture.public.project.prefix },
      });
      expect(result).toMatchObject({ status: 'rejected', code: 'prefix_taken' });
      expect(await database.db.select().from(team).where(eq(team.id, id))).toEqual([]);
      expect(await changeCount()).toBe(before);
    });

    it('allows a prefix that another workspace uses (D4: unique per workspace)', async () => {
      const elsewhere = await createProject(database.db, { prefix: 'OTHR' });
      expect(elsewhere.workspaceId).not.toBe(workspaceId());
      expect(await create(owner(), { default_project: { id: uuid7(), prefix: 'OTHR' } })).toMatchObject({
        status: 'applied',
      });
    });

    it('is id_conflict for a team or project id in use', async () => {
      expect(
        await create(owner(), { id: fixture.team.id, default_project: { id: uuid7(), prefix: 'IDA' } }),
      ).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      expect(
        await create(owner(), { default_project: { id: fixture.public.project.id, prefix: 'IDB' } }),
      ).toMatchObject({ status: 'rejected', code: 'id_conflict' });
    });

    it('is membership_invalid for someone who is not a current member of the workspace', async () => {
      for (const userId of [removedMember(), outsider(), uuid7()]) {
        const id = uuid7();
        const result = await create(owner(), {
          id,
          default_project: { id: uuid7(), prefix: 'MEMB' },
          member_ids: [userId],
        });
        expect(result, userId).toMatchObject({ status: 'rejected', code: 'membership_invalid' });
        expect(await database.db.select().from(team).where(eq(team.id, id))).toEqual([]);
      }
    });

    it('is forbidden for a member; a prefix in the wrong format fails validation', async () => {
      expect(await create(teamMemberId(), { default_project: { id: uuid7(), prefix: 'FORB' } })).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await create(owner(), { default_project: { id: uuid7(), prefix: 'web' } })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    });
  });

  describe('team.rename', () => {
    it('renames with a change; the same name is a no-op; the prefix stays', async () => {
      const renamed = await createTeam(database.db, { workspaceId: workspaceId() });
      const [triage] = await database.db.select().from(project).where(eq(project.id, renamed.defaultProjectId));
      expect(await run(owner(), 'team.rename', { team_id: renamed.id, name: 'Mobile' })).toMatchObject({
        status: 'applied',
        result: {},
      });
      expect((await database.db.select().from(team).where(eq(team.id, renamed.id)))[0]?.name).toBe('Mobile');
      expect(await changesOf(renamed.id)).toHaveLength(1);
      expect(await run(owner(), 'team.rename', { team_id: renamed.id, name: 'Mobile' })).toMatchObject({
        status: 'applied',
      });
      expect(await changesOf(renamed.id)).toHaveLength(1);
      expect(
        (await database.db.select().from(project).where(eq(project.id, renamed.defaultProjectId)))[0]?.prefix,
      ).toBe(triage?.prefix);
    });

    it('is forbidden for a member of the team, not_found for anyone who cannot see it', async () => {
      const rename = (userId: string, teamId = fixture.team.id) =>
        run(userId, 'team.rename', { team_id: teamId, name: 'X' });
      expect(await rename(teamMemberId())).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await rename(nonMember())).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await rename(owner(), uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
      const foreign = await createTeam(database.db, { workspaceId: fixture.viewers.outsiderAtHome.actor.workspaceId });
      expect(await rename(owner(), foreign.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
    });

    it('answers 404 to a person who is not a current member of the workspace', async () => {
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'team.rename', { team_id: fixture.team.id, name: 'X' }).expect(404);
      }
      expect((await database.db.select().from(team).where(eq(team.id, fixture.team.id)))[0]?.name).not.toBe('X');
    });
  });

  describe('team_member.add', () => {
    it('adds a current workspace member with a change; adding them again is a no-op', async () => {
      const target = await createTeam(database.db, { workspaceId: workspaceId() });
      const person = await createWorkspaceMember(database.db, { workspaceId: workspaceId() });
      const add = () => run(owner(), 'team_member.add', { team_id: target.id, user_id: person.userId });
      expect(await add()).toMatchObject({ status: 'applied', result: {} });
      const row = await membership(target.id, person.userId);
      expect(row).toBeDefined();
      expect((await changesOf(row?.id ?? '')).map(({ op, teamId }) => ({ op, teamId }))).toEqual([
        { op: 'upsert', teamId: target.id },
      ]);
      expect(await add()).toMatchObject({ status: 'applied', result: {} });
      expect(await changesOf(row?.id ?? '')).toHaveLength(1);
    });

    it('is membership_invalid for a removed member, another workspace’s person or an unknown id', async () => {
      for (const userId of [removedMember(), outsider(), uuid7()]) {
        expect(
          await run(owner(), 'team_member.add', { team_id: fixture.team.id, user_id: userId }),
          userId,
        ).toMatchObject({
          status: 'rejected',
          code: 'membership_invalid',
        });
      }
    });

    it('is forbidden for a member of the team, not_found for a member outside it', async () => {
      const args = { team_id: fixture.team.id, user_id: nonMember() };
      expect(await run(teamMemberId(), 'team_member.add', args)).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await run(nonMember(), 'team_member.add', args)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await membership(fixture.team.id, nonMember())).toBeUndefined();
    });
  });

  describe('team_member.remove', () => {
    /**
     * A team with a public Triage project, a private project, and Ana in the team and the private project with an
     * issue assigned in each. Ana also has an issue in another team's project, which she keeps.
     */
    async function setup() {
      const web = await createTeam(database.db, { workspaceId: workspaceId() });
      const secret = await createProject(database.db, { teamId: web.id, access: 'private' });
      const ana = await createTeamMember(database.db, { teamId: web.id });
      await createProjectMember(database.db, { projectId: secret.id, userId: ana.userId });
      const inPublic = await createIssue(database.db, { projectId: web.defaultProjectId, assigneeId: ana.userId });
      const inPrivate = await createIssue(database.db, { projectId: secret.id, assigneeId: ana.userId });
      const unassigned = await createIssue(database.db, { projectId: web.defaultProjectId });
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      await createTeamMember(database.db, { teamId: other.id, userId: ana.userId });
      const elsewhere = await createIssue(database.db, { projectId: other.defaultProjectId, assigneeId: ana.userId });
      return { web, secret, ana: ana.userId, anaMembership: ana, inPublic, inPrivate, unassigned, other, elsewhere };
    }
    const remove = (userId: string, teamId: string, memberId: string) =>
      run(userId, 'team_member.remove', { team_id: teamId, user_id: memberId });

    it('removes the team and private project memberships, and unassigns what they can no longer see (D9)', async () => {
      const s = await setup();
      const [privateMembership] = await database.db
        .select()
        .from(projectMember)
        .where(and(eq(projectMember.projectId, s.secret.id), eq(projectMember.userId, s.ana)));

      // The dry run first: it agrees with the removal, and changes nothing.
      const before = await changeCount();
      const dryRun = await impact(owner(), s.web.id, s.ana).expect(200);
      expect(teamMemberRemovalImpactSchema.parse(dryRun.body)).toEqual({ lostProjects: 2, unassignedIssues: 2 });
      expect(dryRun.headers['cache-control']).toBe('no-store');
      expect(await membership(s.web.id, s.ana)).toBeDefined();
      expect((await issueRow(s.inPublic.id))?.assigneeId).toBe(s.ana);
      expect(await changeCount()).toBe(before);

      expect(await remove(owner(), s.web.id, s.ana)).toMatchObject({ status: 'applied', result: {} });
      expect(await membership(s.web.id, s.ana)).toBeUndefined();
      expect(
        await database.db
          .select()
          .from(projectMember)
          .where(and(eq(projectMember.projectId, s.secret.id), eq(projectMember.userId, s.ana))),
      ).toEqual([]);
      expect((await changesOf(s.anaMembership.id)).map(({ op, teamId }) => ({ op, teamId }))).toEqual([
        { op: 'delete', teamId: s.web.id },
      ]);
      expect((await changesOf(privateMembership?.id ?? '')).map(({ op, projectId }) => ({ op, projectId }))).toEqual([
        { op: 'delete', projectId: s.secret.id },
      ]);

      let unassignedNow = 0;
      for (const lost of [s.inPublic, s.inPrivate]) {
        expect((await issueRow(lost.id))?.assigneeId).toBeNull();
        const events = await lostAccessEvents(lost.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ actorId: owner(), data: { from: s.ana, to: null, reason: 'lost_access' } });
        expect(await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, lost.id))).toEqual(
          [],
        );
        expect((await changesOf(lost.id)).map((row) => row.op)).toEqual(['upsert']);
        unassignedNow += events.length;
      }
      expect(unassignedNow).toBe(2);
      // Her issue in the other team stays hers.
      expect((await issueRow(s.elsewhere.id))?.assigneeId).toBe(s.ana);
      expect(await lostAccessEvents(s.elsewhere.id)).toEqual([]);
      expect(await lostAccessEvents(s.unassigned.id)).toEqual([]);

      // Removing her again is a no-op, and the dry run says so.
      const after = await changeCount();
      expect(await remove(owner(), s.web.id, s.ana)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(after);
      expect((await impact(owner(), s.web.id, s.ana).expect(200)).body).toEqual({
        lostProjects: 0,
        unassignedIssues: 0,
      });
    });

    it('does not unassign an owner, who keeps seeing every project; the dry run agrees', async () => {
      const s = await setup();
      await database.db
        .update(workspaceMember)
        .set({ role: 'owner' })
        .where(and(eq(workspaceMember.workspaceId, workspaceId()), eq(workspaceMember.userId, s.ana)));
      expect((await impact(owner(), s.web.id, s.ana).expect(200)).body).toEqual({
        lostProjects: 0,
        unassignedIssues: 0,
      });
      expect(await remove(owner(), s.web.id, s.ana)).toMatchObject({ status: 'applied' });
      expect(await membership(s.web.id, s.ana)).toBeUndefined();
      expect((await issueRow(s.inPublic.id))?.assigneeId).toBe(s.ana);
      expect((await issueRow(s.inPrivate.id))?.assigneeId).toBe(s.ana);
      expect(await lostAccessEvents(s.inPublic.id)).toEqual([]);
    });

    it('is forbidden for a member of the team, not_found for a member outside it, 404 for a non-member', async () => {
      const s = await setup();
      const peer = await createTeamMember(database.db, { teamId: s.web.id });
      expect(await remove(peer.userId, s.web.id, s.ana)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await remove(nonMember(), s.web.id, s.ana)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await remove(owner(), uuid7(), s.ana)).toMatchObject({ status: 'rejected', code: 'not_found' });
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'team_member.remove', { team_id: s.web.id, user_id: s.ana }).expect(404);
      }
      expect(await membership(s.web.id, s.ana)).toBeDefined();
      expect((await issueRow(s.inPublic.id))?.assigneeId).toBe(s.ana);
    });

    // Forced, not left to timing: the change counter is held, so the first push stops just before its commit.
    it('does not miss an issue moving into one of the team’s projects at the same time (D9)', async () => {
      const s = await setup();
      const moving = await createIssue(database.db, { projectId: s.other.defaultProjectId, assigneeId: s.ana });

      const results = await whileLocked(
        holdCounter,
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: s.web.defaultProjectId }),
        () => remove(owner(), s.web.id, s.ana),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: s.web.defaultProjectId, assigneeId: null });
      expect(await lostAccessEvents(moving.id)).toHaveLength(1);
    });

    it('a move that waits for the removal unassigns on its own (D9)', async () => {
      const s = await setup();
      const moving = await createIssue(database.db, { projectId: s.other.defaultProjectId, assigneeId: s.ana });

      const results = await whileLocked(
        holdCounter,
        () => remove(owner(), s.web.id, s.ana),
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: s.web.defaultProjectId }),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: s.web.defaultProjectId, assigneeId: null });
    });

    it('purges the team and its projects on the removed person’s next pull, with their markers gone', async () => {
      const s = await setup();
      const send = (cursor: string | null, held: { teams: string[]; projects: string[] }) =>
        request(app.getHttpServer())
          .post('/api/sync/pull')
          .set(TEST_USER_HEADER, s.ana)
          .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held })
          .expect(200);
      const changesOfAnswer = (body: unknown): Extract<PullResponse, { type: 'changes' }> => {
        const answer = pullResponseSchema.parse(body);
        if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
        return answer;
      };

      const first = changesOfAnswer((await send(null, { teams: [], projects: [] })).body);
      expect(first.bootstrap.teams).toContain(s.web.id);
      expect(first.bootstrap.projects).toEqual(expect.arrayContaining([s.web.defaultProjectId, s.secret.id]));
      const markers = first.changes.filter((c) => c.entity === 'assignment_marker').map((c) => c.id);
      expect(markers).toHaveLength(3);

      expect(await remove(owner(), s.web.id, s.ana)).toMatchObject({ status: 'applied' });

      const next = await send(first.cursor, { teams: first.bootstrap.teams, projects: first.bootstrap.projects });
      const answer = changesOfAnswer(next.body);
      expect(answer.purge.teams).toEqual([s.web.id]);
      expect([...answer.purge.projects].sort()).toEqual([s.web.defaultProjectId, s.secret.id].sort());
      // Nothing of the lost team reaches her: not its rows, not her own markers there. Her other team stays.
      const { purge: _purge, ...shown } = answer;
      const text = JSON.stringify(shown);
      for (const id of [
        s.web.id,
        s.web.defaultProjectId,
        s.secret.id,
        s.inPublic.id,
        s.inPrivate.id,
        s.anaMembership.id,
      ]) {
        expect(text).not.toContain(id);
      }
      expect(answer.changes.filter((c) => c.entity === 'assignment_marker' && c.op === 'upsert')).toEqual([]);
      const left = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.userId, s.ana));
      expect(left.map((row) => row.issueId)).toEqual([s.elsewhere.id]);
      expect(answer.purge.teams).not.toContain(s.other.id);
    });
  });

  describe('GET /api/teams/:teamId/members/:userId/removal-impact', () => {
    it('answers owners only: 403 for a member who sees the team, 404 for anyone who does not', async () => {
      const { viewers } = fixture;
      const answer = (userId: string, teamId = fixture.team.id) => impact(userId, teamId, teamMemberId());
      await answer(viewers.owner.actor.userId).expect(200);
      await answer(viewers.teamMember.actor.userId).expect(403);
      await answer(viewers.projectMember.actor.userId).expect(403);
      for (const viewer of [viewers.nonMember, viewers.removedMember, viewers.outsider]) {
        const response = await answer(viewer.actor.userId).expect(404);
        expect(response.body.code).toBe('not_found');
      }
      await answer(owner(), uuid7()).expect(404);
      const foreign = await createTeam(database.db, { workspaceId: fixture.viewers.outsiderAtHome.actor.workspaceId });
      await answer(owner(), foreign.id).expect(404);
      await impact(owner(), 'not-a-uuid', teamMemberId()).expect(400);
    });

    it('needs a session', async () => {
      await request(app.getHttpServer())
        .get(`/api/teams/${fixture.team.id}/members/${teamMemberId()}/removal-impact`)
        .expect(401);
    });
  });
});
