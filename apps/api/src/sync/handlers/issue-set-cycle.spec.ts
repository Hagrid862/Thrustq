import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, cycle, issue, project, team, workspaceCounter } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createCycle, createIssue, createProject, createTeam, createTeamMember } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `issue.set_cycle` (#421, P2) through the real endpoint: who may set it and in which cycles, the order of the checks,
// what is written and what is not, `issue.create` with a cycle, `issue.move` across teams, and the race with turning
// cycles off.

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('issue.set_cycle', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;
  /** A second team of the workspace, with a public project and a cycle. Only owners see it. */
  let otherTeam: Awaited<ReturnType<typeof createTeam>>;
  let otherProject: Awaited<ReturnType<typeof createProject>>;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
    otherTeam = await createTeam(database.db, { workspaceId: fixture.workspace.id });
    otherProject = await createProject(database.db, { teamId: otherTeam.id });
  });

  afterAll(() => app?.close());

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  /** In the team, not in the private project, not in the other team. */
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const publicProject = () => fixture.public.project;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const setCycle = (userId: string, issueId: string, cycleId: string | null) =>
    run(userId, 'issue.set_cycle', { issue_id: issueId, cycle_id: cycleId });

  const teamCycle = (overrides: Parameters<typeof createCycle>[1] = {}) =>
    createCycle(database.db, { teamId: fixture.team.id, ...overrides });
  const otherCycle = () => createCycle(database.db, { teamId: otherTeam.id });
  const publicIssue = (overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: publicProject().id, ...overrides });

  const cycleOf = async (id: string) =>
    (await database.db.select({ cycleId: issue.cycleId }).from(issue).where(eq(issue.id, id)))[0]?.cycleId;
  const eventsOf = (issueId: string, kind: typeof activityEvent.$inferSelect.kind) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)))
      .orderBy(asc(activityEvent.createdAt));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())))[0]
      ?.lastSeq;

  /** Nothing was written for the issue by a rejected or no-op mutation. */
  const expectUntouched = async (issueId: string, cycleId: string | null, seq: number | undefined) => {
    expect(await cycleOf(issueId)).toBe(cycleId);
    expect(await eventsOf(issueId, 'cycle_changed')).toHaveLength(0);
    expect(await lastSeq()).toBe(seq);
  };

  describe('setting, changing and clearing the cycle', () => {
    it('puts the issue in a cycle of its team: the row, one cycle_changed entry, and a change for the issue and the entry only', async () => {
      const target = await teamCycle();
      const row = await publicIssue();

      expect(await setCycle(teamMember(), row.id, target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await cycleOf(row.id)).toBe(target.id);
      const [event] = await eventsOf(row.id, 'cycle_changed');
      expect(event).toMatchObject({ actorId: teamMember(), data: { from: null, to: target.id } });
      expect((await changesOf(row.id)).map((entry) => entry.op)).toEqual(['upsert']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);
      // The cycle's row is not written: it holds no list of its issues.
      expect(await changesOf(target.id)).toHaveLength(0);
    });

    it('moves it to another cycle, then takes it out with null, each with its own entry', async () => {
      const first = await teamCycle();
      const second = await teamCycle();
      const row = await publicIssue({ cycleId: first.id });

      expect(await setCycle(owner(), row.id, second.id)).toMatchObject({ status: 'applied' });
      expect(await cycleOf(row.id)).toBe(second.id);
      expect(await setCycle(owner(), row.id, null)).toMatchObject({ status: 'applied', result: {} });
      expect(await cycleOf(row.id)).toBeNull();
      expect((await eventsOf(row.id, 'cycle_changed')).map((event) => event.data)).toEqual([
        { from: first.id, to: second.id },
        { from: second.id, to: null },
      ]);
    });

    it('is a no-op for the cycle the issue has, and for null on an issue without one: no entry, no change', async () => {
      const target = await teamCycle();
      const inCycle = await publicIssue({ cycleId: target.id });
      const without = await publicIssue();
      const seq = await lastSeq();

      expect(await setCycle(teamMember(), inCycle.id, target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await setCycle(teamMember(), without.id, null)).toMatchObject({ status: 'applied', result: {} });
      expect(await eventsOf(inCycle.id, 'cycle_changed')).toHaveLength(0);
      expect(await eventsOf(without.id, 'cycle_changed')).toHaveLength(0);
      expect(await lastSeq()).toBe(seq);
    });

    it('does not ask whether cycles are on for the team, or whether the cycle has ended (P2 says neither)', async () => {
      // The fixture's team has cycles off, and a factory cycle is in the past (January 2026).
      const past = await teamCycle({ startsOn: '2020-01-01', endsOn: '2020-01-14' });
      const row = await publicIssue();
      expect(await setCycle(teamMember(), row.id, past.id)).toMatchObject({ status: 'applied' });
      expect(await cycleOf(row.id)).toBe(past.id);
    });

    it('lets two people win in arrival order, both in Activity: the later write is the cycle', async () => {
      const first = await teamCycle();
      const second = await teamCycle();
      const row = await publicIssue();

      const results = await Promise.all([
        setCycle(owner(), row.id, first.id),
        setCycle(teamMember(), row.id, second.id),
      ]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      // In the order they were written: by the change `seq`, taken under a lock held until the commit. An entry's
      // `createdAt` is when its transaction began, which need not be the order the two got the issue's lock.
      const events = await database.db
        .select({ data: activityEvent.data })
        .from(activityEvent)
        .innerJoin(change, eq(change.entityId, activityEvent.id))
        .where(and(eq(activityEvent.issueId, row.id), eq(activityEvent.kind, 'cycle_changed')))
        .orderBy(asc(change.seq));
      expect(events).toHaveLength(2);
      const [firstEvent, secondEvent] = events.map((event) => event.data as { from: string | null; to: string });
      expect(firstEvent?.from).toBeNull();
      expect(await cycleOf(row.id)).toBe(secondEvent?.to);
      // The second entry starts from what the first left.
      expect(secondEvent?.from).toBe(firstEvent?.to);
    });
  });

  describe('checks, in the order of the spec', () => {
    it('invalid_cycle for a cycle of another team that the person can see (an owner), nothing written', async () => {
      const foreign = await otherCycle();
      const row = await publicIssue();
      const seq = await lastSeq();

      expect(await setCycle(owner(), row.id, foreign.id)).toMatchObject({ status: 'rejected', code: 'invalid_cycle' });
      await expectUntouched(row.id, null, seq);
    });

    it('not_found for a cycle of a team the person cannot see, the same as for one that does not exist', async () => {
      const foreign = await otherCycle();
      const row = await publicIssue();
      const seq = await lastSeq();

      const hidden = await setCycle(teamMember(), row.id, foreign.id);
      const missing = await setCycle(teamMember(), row.id, uuid7());
      expect(hidden).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(missing).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(hidden).toMatchObject({ message: (missing as { message: string }).message });
      await expectUntouched(row.id, null, seq);
    });

    it('not_found for an issue the person cannot see, with a cycle of their team', async () => {
      const target = await teamCycle();
      const row = await publicIssue();
      const hiddenIssue = fixture.private.issue;
      const seq = await lastSeq();

      expect(await setCycle(nonMember(), row.id, target.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await setCycle(teamMember(), hiddenIssue.id, target.id)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      await expectUntouched(row.id, null, seq);
      await expectUntouched(hiddenIssue.id, null, seq);
    });

    it('archived for an issue in an archived project, before invalid_cycle, and for null too', async () => {
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      const row = await createIssue(database.db, { projectId: archived.id });
      const target = await teamCycle();
      const seq = await lastSeq();

      expect(await setCycle(owner(), row.id, target.id)).toMatchObject({ status: 'rejected', code: 'archived' });
      expect(await setCycle(owner(), row.id, null)).toMatchObject({ status: 'rejected', code: 'archived' });
      await expectUntouched(row.id, null, seq);
    });

    it('does not let an archived project tell a hidden cycle from a missing one: not_found for both, before archived', async () => {
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      const row = await createIssue(database.db, { projectId: archived.id });
      const foreign = await otherCycle();
      const seq = await lastSeq();

      const hidden = await setCycle(teamMember(), row.id, foreign.id);
      const missing = await setCycle(teamMember(), row.id, uuid7());
      expect(hidden).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(missing).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect((hidden as { message: string }).message).toBe((missing as { message: string }).message);
      await expectUntouched(row.id, null, seq);
    });

    it('validates the arguments: a cycle_id that is not a uuid, and an extra key', async () => {
      const row = await publicIssue();
      expect(await run(owner(), 'issue.set_cycle', { issue_id: row.id, cycle_id: 'nope' })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect(await run(owner(), 'issue.set_cycle', { issue_id: row.id, cycle_id: null, extra: 1 })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    });
  });

  describe('issue.create with a cycle', () => {
    const create = (userId: string, args: Record<string, unknown>) =>
      run(userId, 'issue.create', { id: uuid7(), project_id: publicProject().id, title: 'In a cycle', ...args });

    it('creates the issue in a cycle of its team, with issue_created only (the cycle is part of the issue)', async () => {
      const target = await teamCycle();
      const id = uuid7();
      expect(await create(teamMember(), { id, cycle_id: target.id })).toMatchObject({ status: 'applied' });
      expect(await cycleOf(id)).toBe(target.id);
      expect(await eventsOf(id, 'cycle_changed')).toHaveLength(0);
      expect(await eventsOf(id, 'issue_created')).toHaveLength(1);
      expect(await create(teamMember(), { cycle_id: null })).toMatchObject({ status: 'applied' });
    });

    it('rejects a cycle of another team (invalid_cycle for an owner, not_found otherwise) and takes no number', async () => {
      const foreign = await otherCycle();
      const [before] = await database.db
        .select({ next: project.nextIssueNumber })
        .from(project)
        .where(eq(project.id, publicProject().id));
      expect(await create(owner(), { cycle_id: foreign.id })).toMatchObject({
        status: 'rejected',
        code: 'invalid_cycle',
      });
      expect(await create(teamMember(), { cycle_id: foreign.id })).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await create(teamMember(), { cycle_id: uuid7() })).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      const [after] = await database.db
        .select({ next: project.nextIssueNumber })
        .from(project)
        .where(eq(project.id, publicProject().id));
      expect(after?.next).toBe(before?.next);
    });
  });

  describe('issue.move to a project of another team', () => {
    const move = (issueId: string, projectId: string) =>
      run(owner(), 'issue.move', { issue_id: issueId, project_id: projectId });

    it('clears the cycle with a cycle_changed entry that names no cycle, before the moved entry', async () => {
      const target = await teamCycle();
      const row = await publicIssue({ cycleId: target.id });

      expect(await move(row.id, otherProject.id)).toMatchObject({ status: 'applied' });
      expect(await cycleOf(row.id)).toBeNull();
      const [event] = await eventsOf(row.id, 'cycle_changed');
      expect(event?.data).toEqual({ from: null, to: null, reason: 'moved' });
      expect(JSON.stringify(event)).not.toContain(target.id);
      const all = await database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, row.id))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
      expect(all.map((entry) => entry.kind).filter((kind) => kind !== 'issue_created')).toEqual([
        'cycle_changed',
        'moved',
      ]);
      // The issue and its new entry reach the new project's viewers: both are in the change log.
      expect((await changesOf(event?.id ?? '')).length).toBeGreaterThan(0);
    });

    it('keeps the cycle for a move within the team, and writes no entry for an issue without a cycle', async () => {
      const target = await teamCycle();
      const sibling = await createProject(database.db, { teamId: fixture.team.id });
      const inCycle = await publicIssue({ cycleId: target.id });
      const without = await publicIssue();

      expect(await move(inCycle.id, sibling.id)).toMatchObject({ status: 'applied' });
      expect(await cycleOf(inCycle.id)).toBe(target.id);
      expect(await eventsOf(inCycle.id, 'cycle_changed')).toHaveLength(0);
      expect(await move(without.id, otherProject.id)).toMatchObject({ status: 'applied' });
      expect(await eventsOf(without.id, 'cycle_changed')).toHaveLength(0);
    });
  });

  describe('races', () => {
    it('issue.create with a cycle and team_member.remove in the same team never deadlock', async () => {
      const target = await teamCycle();
      const outcomes: MutationResultEntry[] = [];
      for (let round = 0; round < 12; round++) {
        const member = await createTeamMember(database.db, { teamId: fixture.team.id });
        outcomes.push(
          ...(await Promise.all([
            run(owner(), 'issue.create', {
              id: uuid7(),
              project_id: publicProject().id,
              title: `Raced ${round}`,
              cycle_id: target.id,
            }),
            run(owner(), 'team_member.remove', { team_id: fixture.team.id, user_id: member.userId }),
          ])),
        );
      }
      // `error` is what a deadlock shows as: nothing may answer it.
      expect(outcomes.filter((outcome) => outcome.status === 'error')).toEqual([]);
      expect(outcomes.every((outcome) => outcome.status === 'applied')).toBe(true);
    });

    it('turning cycles off and putting an issue in an empty upcoming cycle never end in an error', async () => {
      const spare = await createTeam(database.db, { workspaceId: workspaceId(), cyclesEnabled: true });
      const upcoming = await createCycle(database.db, {
        teamId: spare.id,
        startsOn: '2999-01-01',
        endsOn: '2999-01-14',
      });
      const project = await createProject(database.db, { teamId: spare.id });
      const row = await createIssue(database.db, { projectId: project.id });

      // Both queue on the team row, one after the other: whichever gets it first, the other finds its result and
      // nothing hits the foreign key.
      const results: Promise<MutationResultEntry>[] = [];
      await database.db.transaction(async (tx) => {
        await tx.select({ id: team.id }).from(team).where(eq(team.id, spare.id)).for('no key update');
        for (const start of [
          () => run(owner(), 'team.set_cycle_settings', { team_id: spare.id, cycles_enabled: false }),
          () => run(owner(), 'issue.set_cycle', { issue_id: row.id, cycle_id: upcoming.id }),
        ]) {
          results.push(start());
          await expect
            .poll(async () => {
              const { rows } = await database.db.execute(
                sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
              );
              return rows.length;
            })
            .toBe(results.length);
        }
      });
      const [off, set] = await Promise.all(results);
      expect(off).toMatchObject({ status: 'applied' });
      const [still] = await database.db.select().from(cycle).where(eq(cycle.id, upcoming.id));
      const inCycle = (await cycleOf(row.id)) === upcoming.id;
      // Either the issue got in first and the cycle was kept, or the cycle was deleted first and the set is not_found.
      if (inCycle) {
        expect(set).toMatchObject({ status: 'applied' });
        expect(still).toBeDefined();
      } else {
        expect(set).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(still).toBeUndefined();
      }
    });
  });
});
