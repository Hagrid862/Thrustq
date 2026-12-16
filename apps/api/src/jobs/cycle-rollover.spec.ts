import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { pullResponseSchema } from '@thrustq/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { activityEvent, change, cycle, issue, notification, team, workspaceCounter } from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createCycle,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { createPinnedClock } from '../test/fixed-clock.js';
import { CycleRollover, rollOverCycles } from './cycle-rollover.js';

// The cycle job (#425, P1, P3), with the day fixed by the test: Wednesday 2026-12-16, one-week cycles that start on
// Mondays. `rollOverCycles` takes the date, and the Nest provider reads it from the pinned clock.

const TODAY = '2026-12-16';

describe.runIf(hasTestDatabase)('the cycle job', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;
  let rollover: CycleRollover;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    rollover = app.get(CycleRollover);
  });

  afterAll(() => app?.close());

  beforeEach(async () => {
    clock.pin(TODAY);
    // The job looks at every team of the database: each test starts with none that has cycles on.
    await database.db.update(team).set({ cyclesEnabled: false });
  });

  const run = (today = TODAY, options = {}) => rollOverCycles(database.db, today, options);

  /** A team with cycles on (one week, Mondays) and the owner who turned them on, and a public project of the team. */
  async function world(overrides: Partial<typeof team.$inferInsert> = {}) {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, {
      workspaceId,
      cyclesEnabled: true,
      cycleLengthWeeks: 1,
      cycleStartWeekday: 1,
      cycleSettingsBy: owner,
      ...overrides,
    });
    const member = (await createTeamMember(database.db, { teamId })).userId;
    const { id: projectId } = await createProject(database.db, { workspaceId, teamId });
    return { workspaceId, teamId, owner, member, projectId };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** The three cycles of a team that turned cycles on on Monday 2026-12-07: 7 to 13, 14 to 20 and 21 to 27 December. */
  async function threeCycles(w: World) {
    const make = (startsOn: string, endsOn: string) =>
      createCycle(database.db, { workspaceId: w.workspaceId, teamId: w.teamId, startsOn, endsOn });
    return [
      await make('2026-12-07', '2026-12-13'),
      await make('2026-12-14', '2026-12-20'),
      await make('2026-12-21', '2026-12-27'),
    ] as const;
  }

  const cyclesOf = async (teamId: string) =>
    (await database.db.select().from(cycle).where(eq(cycle.teamId, teamId)).orderBy(asc(cycle.number))).map(
      (row) => [row.number, row.startsOn, row.endsOn] as const,
    );
  const cycleOfIssue = async (issueId: string) =>
    (await database.db.select({ cycleId: issue.cycleId }).from(issue).where(eq(issue.id, issueId)))[0]?.cycleId;
  /** The rollover entries of an issue (the factory also writes its `issue_created`). */
  const entriesOf = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'cycle_rollover')))
      .orderBy(asc(activityEvent.id));
  const lastSeq = async (w: World) =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, w.workspaceId)))[0]
      ?.lastSeq;

  describe('creation', () => {
    it('makes the current cycle and the next two for a team with cycles on and none yet', async () => {
      const w = await world();
      const result = await run();
      expect(result).toMatchObject({ teams: 1, cyclesWritten: 3, issuesMoved: 0 });
      expect(await cyclesOf(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-20'],
        [2, '2026-12-21', '2026-12-27'],
        [3, '2026-12-28', '2027-01-03'],
      ]);
    });

    it('adds the cycle that is missing, with the highest number plus one, and leaves the others as they are', async () => {
      const w = await world();
      const [first, second] = await threeCycles(w);
      await database.db.delete(cycle).where(and(eq(cycle.teamId, w.teamId), eq(cycle.number, 3)));
      await run();
      expect(await cyclesOf(w.teamId)).toEqual([
        [1, '2026-12-07', '2026-12-13'],
        [2, '2026-12-14', '2026-12-20'],
        [3, '2026-12-21', '2026-12-27'],
        [4, '2026-12-28', '2027-01-03'],
      ]);
      expect(
        await database.db
          .select({ id: cycle.id })
          .from(cycle)
          .where(inArray(cycle.id, [first.id, second.id])),
      ).toHaveLength(2);
    });

    it('writes a change for each cycle it made, so a client gets them', async () => {
      const w = await world();
      const before = await lastSeq(w);
      await run();
      const rows = await database.db
        .select({ entity: change.entity, op: change.op, teamId: change.teamId })
        .from(change)
        .where(eq(change.workspaceId, w.workspaceId))
        .orderBy(asc(change.seq));
      expect(before).toBe(0);
      expect(rows).toEqual(Array(3).fill({ entity: 'cycle', op: 'upsert', teamId: w.teamId }));
    });

    it('leaves a team with cycles off alone', async () => {
      const w = await world({ cyclesEnabled: false });
      const result = await run();
      expect(result.teams).toBe(0);
      expect(await cyclesOf(w.teamId)).toEqual([]);
    });
  });

  describe('rollover', () => {
    it('moves the issues of an ended cycle that are not Done or Canceled to the running cycle, one entry each', async () => {
      const w = await world();
      const [ended, running, upcoming] = await threeCycles(w);
      const inEnded = (overrides: Partial<typeof issue.$inferInsert> = {}) =>
        createIssue(database.db, { projectId: w.projectId, cycleId: ended.id, ...overrides });
      const todo = await inEnded({ status: 'todo' });
      const backlog = await inEnded({ status: 'backlog' });
      const progress = await inEnded({ status: 'in_progress' });
      const review = await inEnded({ status: 'in_review' });
      const done = await inEnded({ status: 'done' });
      const canceled = await inEnded({ status: 'canceled' });
      const current = await createIssue(database.db, { projectId: w.projectId, cycleId: running.id });
      const later = await createIssue(database.db, { projectId: w.projectId, cycleId: upcoming.id });
      const none = await createIssue(database.db, { projectId: w.projectId });

      const result = await run();
      // One cycle was missing: the team had only the current one and one upcoming.
      expect(result).toMatchObject({ teams: 1, cyclesWritten: 1, issuesMoved: 4 });

      for (const moved of [todo, backlog, progress, review]) {
        expect(await cycleOfIssue(moved.id)).toBe(running.id);
        const entries = await entriesOf(moved.id);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          kind: 'cycle_rollover',
          // P3: the owner who last changed the cycle settings, not the person who made the issue.
          actorId: w.owner,
          data: { from: ended.id, to: running.id },
        });
      }
      expect(await cycleOfIssue(done.id)).toBe(ended.id);
      expect(await cycleOfIssue(canceled.id)).toBe(ended.id);
      expect(await cycleOfIssue(current.id)).toBe(running.id);
      expect(await cycleOfIssue(later.id)).toBe(upcoming.id);
      expect(await cycleOfIssue(none.id)).toBeNull();
      for (const untouched of [done, canceled, current, later, none]) expect(await entriesOf(untouched.id)).toEqual([]);
    });

    it('writes a change for each moved issue and its entry, and no notification', async () => {
      const w = await world();
      const [ended] = await threeCycles(w);
      const moved = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id });
      const before = (await lastSeq(w)) ?? 0;
      await run();
      const [entry] = await entriesOf(moved.id);
      const rows = await database.db
        .select({ entity: change.entity, entityId: change.entityId, op: change.op })
        .from(change)
        .where(eq(change.workspaceId, w.workspaceId))
        .orderBy(asc(change.seq));
      expect(rows.slice(before).filter((row) => row.entity !== 'cycle')).toEqual([
        { entity: 'issue', entityId: moved.id, op: 'upsert' },
        { entity: 'activity_event', entityId: entry?.id, op: 'upsert' },
      ]);
      expect(
        await database.db.select({ id: notification.id }).from(notification).where(eq(notification.issueId, moved.id)),
      ).toEqual([]);
    });

    it('leaves the issues of an archived project, and of a team with cycles off, where they are', async () => {
      const w = await world();
      const [ended] = await threeCycles(w);
      const archived = await createProject(database.db, {
        workspaceId: w.workspaceId,
        teamId: w.teamId,
        archivedAt: new Date('2026-12-01T00:00:00Z'),
      });
      const frozen = await createIssue(database.db, { projectId: archived.id, cycleId: ended.id });

      const off = await world({ cyclesEnabled: false });
      const [offEnded] = await threeCycles(off);
      const waiting = await createIssue(database.db, { projectId: off.projectId, cycleId: offEnded.id });

      await run();
      expect(await cycleOfIssue(frozen.id)).toBe(ended.id);
      expect(await cycleOfIssue(waiting.id)).toBe(offEnded.id);
    });

    it('moves nothing, and says so, for a team with no recorded owner of the settings, but still makes its cycles', async () => {
      const w = await world({ cycleSettingsBy: null });
      const [ended] = await threeCycles(w);
      const stuck = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id });
      const warnings: string[] = [];
      const result = await run(TODAY, { logger: { warn: (m: string) => warnings.push(m), error: () => {} } });
      expect(result).toMatchObject({ issuesMoved: 0, teamsWithoutActor: 1 });
      expect(warnings).toHaveLength(1);
      expect(await cycleOfIssue(stuck.id)).toBe(ended.id);
      expect((await cyclesOf(w.teamId)).length).toBeGreaterThanOrEqual(3);
    });

    it('goes on in batches until every issue is moved', async () => {
      const w = await world();
      const [ended, running] = await threeCycles(w);
      const issues = [];
      for (let n = 0; n < 5; n++)
        issues.push(await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id }));
      const result = await run(TODAY, { batchSize: 2 });
      expect(result.issuesMoved).toBe(5);
      for (const moved of issues) expect(await cycleOfIssue(moved.id)).toBe(running.id);
    });
  });

  describe('after downtime', () => {
    it('catches up after a week without a run: issues of every ended cycle go to the running cycle, and the missing cycles are made', async () => {
      const w = await world();
      const [first, second, third] = await threeCycles(w);
      const fromFirst = await createIssue(database.db, { projectId: w.projectId, cycleId: first.id, status: 'todo' });
      const fromSecond = await createIssue(database.db, {
        projectId: w.projectId,
        cycleId: second.id,
        status: 'in_progress',
      });
      const finished = await createIssue(database.db, { projectId: w.projectId, cycleId: first.id, status: 'done' });

      // The last run was on 2026-12-16; nothing ran until Thursday 2026-12-24: cycles 1 and 2 ended, cycle 3 is running.
      const result = await run('2026-12-24');
      expect(result).toMatchObject({ cyclesWritten: 2, issuesMoved: 2 });
      expect(await cycleOfIssue(fromFirst.id)).toBe(third.id);
      expect(await cycleOfIssue(fromSecond.id)).toBe(third.id);
      expect(await cycleOfIssue(finished.id)).toBe(first.id);
      expect((await entriesOf(fromFirst.id)).map((entry) => entry.data)).toEqual([{ from: first.id, to: third.id }]);
      expect((await entriesOf(fromSecond.id)).map((entry) => entry.data)).toEqual([{ from: second.id, to: third.id }]);
      expect(await cyclesOf(w.teamId)).toEqual([
        [1, '2026-12-07', '2026-12-13'],
        [2, '2026-12-14', '2026-12-20'],
        [3, '2026-12-21', '2026-12-27'],
        [4, '2026-12-28', '2027-01-03'],
        [5, '2027-01-04', '2027-01-10'],
      ]);
    });

    it('makes a new current cycle when every cycle has ended, and moves the issues there', async () => {
      const w = await world();
      const [, , third] = await threeCycles(w);
      const stuck = await createIssue(database.db, { projectId: w.projectId, cycleId: third.id });

      // Tuesday 2027-01-05: all three ended on 27 December.
      await run('2027-01-05');
      const rows = await cyclesOf(w.teamId);
      expect(rows.slice(3)).toEqual([
        [4, '2027-01-04', '2027-01-10'],
        [5, '2027-01-11', '2027-01-17'],
        [6, '2027-01-18', '2027-01-24'],
      ]);
      const [fourth] = await database.db
        .select()
        .from(cycle)
        .where(and(eq(cycle.teamId, w.teamId), eq(cycle.number, 4)));
      expect(await cycleOfIssue(stuck.id)).toBe(fourth?.id);
    });
  });

  describe('a day that belongs to no cycle', () => {
    // A start day changed from Monday to Wednesday left 21 and 22 December (Monday and Tuesday) between two cycles, as
    // `team.set_cycle_settings` lays them out: 14 to 20 (ended), 23 to 29 and 30 December to 5 January.
    async function withGap(planned: number) {
      const w = await world({ cycleStartWeekday: 3 });
      const make = (startsOn: string, endsOn: string) =>
        createCycle(database.db, { workspaceId: w.workspaceId, teamId: w.teamId, startsOn, endsOn });
      const ended = await make('2026-12-14', '2026-12-20');
      const next = await make('2026-12-23', '2026-12-29');
      if (planned > 1) await make('2026-12-30', '2027-01-05');
      return { w, ended, next };
    }

    it('leaves the planned cycles where they are and moves the issues to the next one to start', async () => {
      const { w, ended, next } = await withGap(2);
      const stuck = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id });
      const planned = await createIssue(database.db, { projectId: w.projectId, cycleId: next.id });

      const result = await run('2026-12-21');
      expect(result).toMatchObject({ cyclesWritten: 0, issuesMoved: 1 });
      expect(await cyclesOf(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-20'],
        [2, '2026-12-23', '2026-12-29'],
        [3, '2026-12-30', '2027-01-05'],
      ]);
      expect(await cycleOfIssue(stuck.id)).toBe(next.id);
      expect(await cycleOfIssue(planned.id)).toBe(next.id);
      expect(await entriesOf(planned.id)).toEqual([]);

      // Two days later cycle 2 is running: the issue stays, and the cycle after the planned ones is made.
      expect(await run('2026-12-23')).toMatchObject({ cyclesWritten: 1, issuesMoved: 0 });
      expect(await cycleOfIssue(stuck.id)).toBe(next.id);
      expect((await cyclesOf(w.teamId)).at(-1)).toEqual([4, '2027-01-06', '2027-01-12']);
    });

    it('adds the cycle that is missing after the last one, and moves none of the others', async () => {
      const { w } = await withGap(1);
      await run('2026-12-21');
      expect(await cyclesOf(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-20'],
        [2, '2026-12-23', '2026-12-29'],
        [3, '2026-12-30', '2027-01-05'],
      ]);
    });
  });

  describe('running again', () => {
    it('changes nothing the second time: no row, no entry and no change', async () => {
      const w = await world();
      const [ended] = await threeCycles(w);
      const moved = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id });

      expect(await run()).toMatchObject({ cyclesWritten: 1, issuesMoved: 1 });
      const seq = await lastSeq(w);
      const entries = await entriesOf(moved.id);
      const cycles = await cyclesOf(w.teamId);

      expect(await run()).toEqual({ teams: 1, cyclesWritten: 0, issuesMoved: 0, teamsWithoutActor: 0 });
      expect(await lastSeq(w)).toBe(seq);
      expect(await entriesOf(moved.id)).toEqual(entries);
      expect(await cyclesOf(w.teamId)).toEqual(cycles);
    });

    it('moves each issue once when two runs overlap, as two API instances could', async () => {
      const w = await world();
      const [ended, running] = await threeCycles(w);
      const issues = [];
      for (let n = 0; n < 6; n++)
        issues.push(await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id }));

      await Promise.all([run(TODAY, { batchSize: 2 }), run(TODAY, { batchSize: 2 })]);

      for (const moved of issues) {
        expect(await cycleOfIssue(moved.id)).toBe(running.id);
        expect(await entriesOf(moved.id)).toHaveLength(1);
      }
      expect(await cyclesOf(w.teamId)).toHaveLength(4);
    });

    it('does not wait for an issue a person holds, and does not block their write', async () => {
      // The job creates the cycles first (it takes the workspace counter), then skips the locked issue. Without
      // `skip locked` it would wait for the issue while the person's write waits for the counter: a deadlock.
      const w = await world();
      const ended = await createCycle(database.db, {
        workspaceId: w.workspaceId,
        teamId: w.teamId,
        startsOn: '2026-12-07',
        endsOn: '2026-12-13',
      });
      const row = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked!: () => void;
      const holding = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const person = database.db.transaction(async (tx) => {
        await tx.select().from(issue).where(eq(issue.id, row.id)).for('update');
        locked();
        await gate;
        await changes.upsert(tx, 'issue', [row.id]); // takes the counter, as a push does
      });
      await holding;
      const job = run();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      release();
      await expect(Promise.all([person, job])).resolves.toBeDefined();

      expect(await cycleOfIssue(row.id)).toBe(ended.id); // left for the next run
      expect((await run()).issuesMoved).toBe(1);
    });
  });

  describe('what a client sees', () => {
    const pull = async (
      userId: string,
      workspaceId: string,
      cursor: string | null,
      held = { teams: [] as string[], projects: [] as string[] },
    ) => {
      const response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({ protocol_version: 1, workspace_id: workspaceId, cursor, held });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const answer = pullResponseSchema.parse(response.body);
      if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
      return answer;
    };

    it('sends the moved issue and its cycle_rollover entry on the next pull, to a member of the team and not to an outsider', async () => {
      const w = await world();
      const [ended, running] = await threeCycles(w);
      const moved = await createIssue(database.db, { projectId: w.projectId, cycleId: ended.id, status: 'todo' });
      const outsider = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId })).userId;

      // A client that is up to date: the first pull gives the cursor and what it holds.
      const first = await pull(w.member, w.workspaceId, null);
      const held = { teams: first.bootstrap.teams, projects: first.bootstrap.projects };
      expect(held.teams).toContain(w.teamId);
      const outsiderFirst = await pull(outsider, w.workspaceId, null);
      const outsiderHeld = { teams: outsiderFirst.bootstrap.teams, projects: outsiderFirst.bootstrap.projects };

      const result = await rollover.run();
      expect(result.issuesMoved).toBe(1);

      const next = await pull(w.member, w.workspaceId, first.cursor, held);
      const issueChange = next.changes.find((entry) => entry.entity === 'issue' && entry.id === moved.id);
      expect(issueChange).toMatchObject({ op: 'upsert', row: { id: moved.id, cycle_id: running.id } });
      const entry = next.changes.find((candidate) => candidate.entity === 'activity_event');
      expect(entry).toMatchObject({
        op: 'upsert',
        row: {
          issue_id: moved.id,
          kind: 'cycle_rollover',
          actor_id: w.owner,
          data: { from: ended.id, to: running.id },
        },
      });
      expect(next.changes.filter((candidate) => candidate.entity === 'cycle')).toHaveLength(1);

      // Cycles are team data (docs/product/cycles.md): a workspace member outside the team gets none of them.
      const theirs = await pull(outsider, w.workspaceId, outsiderFirst.cursor, outsiderHeld);
      expect(theirs.changes.filter((candidate) => candidate.entity === 'cycle')).toEqual([]);
    });
  });
});
