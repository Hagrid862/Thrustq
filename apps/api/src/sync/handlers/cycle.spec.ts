import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CLOCK } from '../../common/clock.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, cycle, issue, team } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createCycle,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createPinnedClock } from '../../test/fixed-clock.js';

// The cycle mutations (#419, #705) and auto-add, through the real push endpoint with the
// clock pinned to Wednesday 2026-12-16. Dates are whole days in UTC; Monday is weekday 1.

let counter = 0;
const uuid7 = () => `0193f400-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

const TODAY = '2026-12-16';

describe.runIf(hasTestDatabase)('cycle mutations', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;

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
    clock.pin(TODAY);
  });

  afterAll(() => app?.close());

  /** A workspace with an owner, a team with one member, and a member of the workspace outside the team. */
  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, { workspaceId });
    const member = (await createTeamMember(database.db, { teamId })).userId;
    const outsider = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    return { workspaceId, teamId, owner, member, outsider };
  }
  type World = Awaited<ReturnType<typeof world>>;

  const push = (w: World, userId: string, name: string, args: Record<string, unknown>) => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    return request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: uuid7(), mutations: [mutation] });
  };

  const run = async (
    w: World,
    userId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<MutationResultEntry> => {
    const response = await push(w, userId, name, args).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const settings = (w: World, args: Record<string, unknown>, userId = w.owner) =>
    run(w, userId, 'team.set_cycle_settings', { team_id: w.teamId, ...args });

  const cyclesOf = (teamId: string) =>
    database.db
      .select({
        id: cycle.id,
        number: cycle.number,
        name: cycle.name,
        startsOn: cycle.startsOn,
        endsOn: cycle.endsOn,
      })
      .from(cycle)
      .where(eq(cycle.teamId, teamId))
      .orderBy(asc(cycle.number));
  const dates = async (teamId: string) => (await cyclesOf(teamId)).map((row) => [row.number, row.startsOn, row.endsOn]);

  const teamRow = async (teamId: string) => {
    const [row] = await database.db.select().from(team).where(eq(team.id, teamId));
    if (!row) throw new Error('no team');
    return row;
  };

  const lastSeq = async (w: World) => {
    const rows = await database.db
      .select({ seq: change.seq })
      .from(change)
      .where(eq(change.workspaceId, w.workspaceId));
    return rows.reduce((max, row) => Math.max(max, row.seq), 0);
  };
  const changesAfter = (w: World, seq: number) =>
    database.db
      .select({ entity: change.entity, entityId: change.entityId, op: change.op, teamId: change.teamId })
      .from(change)
      .where(and(eq(change.workspaceId, w.workspaceId), gt(change.seq, seq)))
      .orderBy(asc(change.seq));

  describe('team.set_cycle_settings', () => {
    it('turns cycles on: the current cycle and the next two, numbered from 1, and records who did it', async () => {
      const w = await world();
      expect(await settings(w, { cycles_enabled: true })).toMatchObject({ status: 'applied' });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2026-12-28', '2027-01-10'],
        [3, '2027-01-11', '2027-01-24'],
      ]);
      expect(await teamRow(w.teamId)).toMatchObject({
        cyclesEnabled: true,
        cycleLengthWeeks: 2,
        cycleStartWeekday: 1,
        cycleSettingsBy: w.owner,
      });
    });

    it('takes the length and the start day with it, and starts on the latest start day on or before today', async () => {
      const w = await world();
      await settings(w, { cycles_enabled: true, cycle_length_weeks: 1, cycle_start_weekday: 3 });
      // Wednesday is today: the current cycle starts today.
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-16', '2026-12-22'],
        [2, '2026-12-23', '2026-12-29'],
        [3, '2026-12-30', '2027-01-05'],
      ]);
    });

    it('writes the team and the new cycles to the change log, in the team scope', async () => {
      const w = await world();
      const before = await lastSeq(w);
      await settings(w, { cycles_enabled: true });
      const written = await changesAfter(w, before);
      expect(written.map((row) => row.entity).sort()).toEqual(['cycle', 'cycle', 'cycle', 'team']);
      for (const row of written) expect(row).toMatchObject({ op: 'upsert', teamId: w.teamId });
    });

    it('applies a new length from the next cycle that has not started, keeping ids and numbers', async () => {
      const w = await world();
      await settings(w, { cycles_enabled: true });
      const before = await cyclesOf(w.teamId);
      await settings(w, { cycle_length_weeks: 1 });
      const after = await cyclesOf(w.teamId);
      expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2026-12-28', '2027-01-03'],
        [3, '2027-01-04', '2027-01-10'],
      ]);
      expect((await teamRow(w.teamId)).cycleLengthWeeks).toBe(1);
    });

    it('lays out the cycles that have not started again for a new start day, leaving the days between unowned', async () => {
      const w = await world();
      await settings(w, { cycles_enabled: true });
      await settings(w, { cycle_start_weekday: 3 });
      // The current cycle ended on Sunday 12-27; the next start day is Wednesday 12-30.
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2026-12-30', '2027-01-12'],
        [3, '2027-01-13', '2027-01-26'],
      ]);
    });

    describe('on a day between two cycles', () => {
      // Turned on, then moved to Wednesdays: 12-28 and 12-29 belong to no cycle.
      async function inTheGap(run: (w: World) => Promise<void>) {
        const w = await world();
        await settings(w, { cycles_enabled: true });
        await settings(w, { cycle_start_weekday: 3 });
        clock.pin('2026-12-28');
        try {
          await run(w);
        } finally {
          clock.pin(TODAY);
        }
      }

      it('stores a new length and start day without moving the planned cycles or making one for the day', () =>
        inTheGap(async (w) => {
          const planned = await dates(w.teamId);
          const seq = await lastSeq(w);
          expect(await settings(w, { cycle_length_weeks: 1, cycle_start_weekday: 1 })).toMatchObject({
            status: 'applied',
          });
          expect(await dates(w.teamId)).toEqual(planned);
          expect((await changesAfter(w, seq)).map((row) => row.entity)).toEqual(['team']);
          expect(await teamRow(w.teamId)).toMatchObject({ cycleLengthWeeks: 1, cycleStartWeekday: 1 });
        }));

      it('adds a missing upcoming cycle at the end, with the new settings', () =>
        inTheGap(async (w) => {
          await database.db.delete(cycle).where(and(eq(cycle.teamId, w.teamId), eq(cycle.number, 3)));
          await settings(w, { cycle_length_weeks: 1 });
          expect(await dates(w.teamId)).toEqual([
            [1, '2026-12-14', '2026-12-27'],
            [2, '2026-12-30', '2027-01-12'],
            [3, '2027-01-13', '2027-01-19'],
          ]);
        }));
    });

    it('is a no-op when nothing changes: no change, no new owner', async () => {
      const w = await world();
      await settings(w, { cycles_enabled: true });
      const other = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      const seq = await lastSeq(w);
      for (const args of [
        { cycles_enabled: true },
        { cycles_enabled: true, cycle_length_weeks: 2, cycle_start_weekday: 1 },
        { cycle_length_weeks: 2 },
      ]) {
        expect(await settings(w, args, other)).toMatchObject({ status: 'applied' });
      }
      expect(await lastSeq(w)).toBe(seq);
      expect((await teamRow(w.teamId)).cycleSettingsBy).toBe(w.owner);
      expect(await cyclesOf(w.teamId)).toHaveLength(3);
    });

    it('stores new settings while cycles are off and creates nothing', async () => {
      const w = await world();
      await settings(w, { cycle_length_weeks: 3 });
      expect(await cyclesOf(w.teamId)).toEqual([]);
      expect(await teamRow(w.teamId)).toMatchObject({ cyclesEnabled: false, cycleLengthWeeks: 3 });
      await settings(w, { cycles_enabled: true });
      expect((await dates(w.teamId))[0]).toEqual([1, '2026-12-14', '2027-01-03']);
    });

    describe('turning cycles off', () => {
      it('removes the cycles that have not started and have no issue, and keeps the current and past ones', async () => {
        const w = await world();
        // A past cycle from an earlier time, then on, then off.
        await createCycle(database.db, {
          teamId: w.teamId,
          number: 1,
          startsOn: '2026-11-30',
          endsOn: '2026-12-13',
        });
        await settings(w, { cycles_enabled: true });
        expect(await dates(w.teamId)).toHaveLength(4);
        const seq = await lastSeq(w);
        await settings(w, { cycles_enabled: false });
        expect(await dates(w.teamId)).toEqual([
          [1, '2026-11-30', '2026-12-13'],
          [2, '2026-12-14', '2026-12-27'],
        ]);
        expect((await teamRow(w.teamId)).cyclesEnabled).toBe(false);
        const written = await changesAfter(w, seq);
        expect(written.filter((row) => row.entity === 'cycle' && row.op === 'delete')).toHaveLength(2);
      });

      it('keeps an upcoming cycle that has an issue, and numbers on from it when cycles come back', async () => {
        const w = await world();
        await settings(w, { cycles_enabled: true });
        const [, second] = await cyclesOf(w.teamId);
        const { id: projectId } = await createProject(database.db, { teamId: w.teamId });
        const { id: issueId } = await createIssue(database.db, { projectId });
        await database.db.update(issue).set({ cycleId: second?.id }).where(eq(issue.id, issueId));
        await settings(w, { cycles_enabled: false });
        expect(await dates(w.teamId)).toEqual([
          [1, '2026-12-14', '2026-12-27'],
          [2, '2026-12-28', '2027-01-10'],
        ]);

        // Back on with another length: the kept cycle is laid out again under its own id and number.
        await settings(w, { cycles_enabled: true, cycle_length_weeks: 1 });
        expect((await cyclesOf(w.teamId))[1]?.id).toBe(second?.id);
        expect(await dates(w.teamId)).toEqual([
          [1, '2026-12-14', '2026-12-27'],
          [2, '2026-12-28', '2027-01-03'],
          [3, '2027-01-04', '2027-01-10'],
        ]);
      });

      it('lets the cycles that were kept become the current one when cycles come back after a long time', async () => {
        const w = await world();
        await createCycle(database.db, { teamId: w.teamId, number: 1, startsOn: '2026-11-02', endsOn: '2026-11-15' });
        await createCycle(database.db, { teamId: w.teamId, number: 2, startsOn: '2026-11-16', endsOn: '2026-11-29' });
        await createCycle(database.db, { teamId: w.teamId, number: 3, startsOn: '2026-12-21', endsOn: '2027-01-03' });
        await settings(w, { cycles_enabled: true });
        // Nothing is running on 12-16 and cycle 2 ended on 11-29: cycle 3 (not started) becomes the current one, on
        // the latest start day, and two more follow.
        expect(await dates(w.teamId)).toEqual([
          [1, '2026-11-02', '2026-11-15'],
          [2, '2026-11-16', '2026-11-29'],
          [3, '2026-12-14', '2026-12-27'],
          [4, '2026-12-28', '2027-01-10'],
          [5, '2027-01-11', '2027-01-24'],
        ]);
      });

      it('never lets a new current cycle overlap the one that just ended', async () => {
        const w = await world();
        // Ended on Tuesday 12-15; a cycle from the latest Monday (12-14) would overlap it.
        await createCycle(database.db, { teamId: w.teamId, number: 7, startsOn: '2026-12-01', endsOn: '2026-12-15' });
        await settings(w, { cycles_enabled: true });
        expect(await dates(w.teamId)).toEqual([
          [7, '2026-12-01', '2026-12-15'],
          [8, '2026-12-16', '2026-12-27'],
          [9, '2026-12-28', '2027-01-10'],
          [10, '2027-01-11', '2027-01-24'],
        ]);
      });
    });

    describe('checks', () => {
      it('refuses a member of the team with forbidden and writes nothing', async () => {
        const w = await world();
        const seq = await lastSeq(w);
        expect(await settings(w, { cycles_enabled: true }, w.member)).toMatchObject({
          status: 'rejected',
          code: 'forbidden',
        });
        expect(await lastSeq(w)).toBe(seq);
        expect(await cyclesOf(w.teamId)).toEqual([]);
        expect((await teamRow(w.teamId)).cyclesEnabled).toBe(false);
      });

      it('answers not_found for a person who cannot see the team, and for a team that does not exist', async () => {
        const w = await world();
        expect(await settings(w, { cycles_enabled: true }, w.outsider)).toMatchObject({
          status: 'rejected',
          code: 'not_found',
        });
        expect(
          await run(w, w.owner, 'team.set_cycle_settings', { team_id: uuid7(), cycles_enabled: true }),
        ).toMatchObject({ status: 'rejected', code: 'not_found' });
        const elsewhere = await world();
        expect(
          await run(w, w.owner, 'team.set_cycle_settings', { team_id: elsewhere.teamId, cycles_enabled: true }),
        ).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await cyclesOf(elsewhere.teamId)).toEqual([]);
      });

      it.each([
        ['a length of 0', { cycle_length_weeks: 0 }],
        ['a length of 9', { cycle_length_weeks: 9 }],
        ['a start day of 7', { cycle_start_weekday: 7 }],
        ['nothing to change', {}],
        ['an unknown key', { cycles_enabled: true, color: 'red' }],
        ['cycles_enabled as text', { cycles_enabled: 'yes' }],
      ])('refuses %s as validation_failed', async (_, args) => {
        const w = await world();
        expect(await settings(w, args)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
      });
    });

    it('creates the cycles once when two owners turn them on at the same time', async () => {
      const w = await world();
      const other = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      const results = await Promise.all([
        settings(w, { cycles_enabled: true }),
        settings(w, { cycles_enabled: true }, other),
      ]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2026-12-28', '2027-01-10'],
        [3, '2027-01-11', '2027-01-24'],
      ]);
    });
  });

  describe('cycle.rename', () => {
    async function withCycle() {
      const w = await world();
      const row = await createCycle(database.db, { teamId: w.teamId });
      return { w, cycleId: row.id };
    }
    const rename = (w: World, userId: string, cycleId: string, name: string | null) =>
      run(w, userId, 'cycle.rename', { cycle_id: cycleId, name });

    it('names a cycle (trimmed), renames it, and removes the name with null; each is one cycle upsert', async () => {
      const { w, cycleId } = await withCycle();
      const seq = await lastSeq(w);
      expect(await rename(w, w.owner, cycleId, '  Launch  ')).toMatchObject({ status: 'applied' });
      expect((await cyclesOf(w.teamId))[0]?.name).toBe('Launch');
      await rename(w, w.owner, cycleId, 'Polish');
      await rename(w, w.owner, cycleId, null);
      expect((await cyclesOf(w.teamId))[0]?.name).toBeNull();
      const written = await changesAfter(w, seq);
      expect(written).toHaveLength(3);
      for (const row of written) expect(row).toMatchObject({ entity: 'cycle', entityId: cycleId, op: 'upsert' });
    });

    it('is a no-op for the name it already has', async () => {
      const { w, cycleId } = await withCycle();
      await rename(w, w.owner, cycleId, 'Launch');
      const seq = await lastSeq(w);
      await rename(w, w.owner, cycleId, 'Launch');
      await rename(w, w.owner, cycleId, ' Launch ');
      expect(await lastSeq(w)).toBe(seq);
      const noName = await createCycle(database.db, { teamId: w.teamId });
      await rename(w, w.owner, noName.id, null);
      expect(await lastSeq(w)).toBe(seq);
    });

    it('refuses a member with forbidden, a person outside the team with not_found, and a missing cycle', async () => {
      const { w, cycleId } = await withCycle();
      expect(await rename(w, w.member, cycleId, 'zq-mine')).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await rename(w, w.outsider, cycleId, 'zq-mine')).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await rename(w, w.owner, uuid7(), 'zq-mine')).toMatchObject({ status: 'rejected', code: 'not_found' });
      const elsewhere = await withCycle();
      expect(await rename(w, w.owner, elsewhere.cycleId, 'zq-mine')).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect((await cyclesOf(w.teamId))[0]?.name).toBeNull();
    });

    it.each([
      ['an empty name', ''],
      ['a blank name', '   '],
      ['a name over 80 characters', 'x'.repeat(81)],
    ])('refuses %s as validation_failed', async (_, name) => {
      const { w, cycleId } = await withCycle();
      expect(await rename(w, w.owner, cycleId, name)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });
  });

  /** Cycles on, with the current cycle (12-14 to 12-27) and the next two, as `cyclesOf` reads them. */
  async function cycling() {
    const w = await world();
    await settings(w, { cycles_enabled: true });
    const [current, next, later] = await cyclesOf(w.teamId);
    if (!current || !next || !later) throw new Error('expected three cycles');
    return { w, current, next, later };
  }
  const options = (w: World, args: Record<string, unknown>, userId = w.owner) =>
    run(w, userId, 'team.set_cycle_options', { team_id: w.teamId, ...args });

  describe('team.set_cycle_options', () => {
    it('leaves the weeks of a new cooldown after each cycle that has not started', async () => {
      const { w } = await cycling();
      expect(await options(w, { cooldown_weeks: 1 })).toMatchObject({ status: 'applied' });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2027-01-04', '2027-01-17'],
        [3, '2027-01-25', '2027-02-07'],
      ]);
      expect((await teamRow(w.teamId)).cycleCooldownWeeks).toBe(1);
    });

    it('stores auto-add, writes nothing for what is already so, and refuses a member', async () => {
      const { w } = await cycling();
      expect(await options(w, { auto_add: true })).toMatchObject({ status: 'applied' });
      expect((await teamRow(w.teamId)).cycleAutoAdd).toBe(true);
      const seq = await lastSeq(w);
      await options(w, { auto_add: true, cooldown_weeks: 0 });
      expect(await lastSeq(w)).toBe(seq);
      expect(await options(w, { auto_add: false }, w.member)).toMatchObject({ status: 'rejected', code: 'forbidden' });
    });

    it.each([
      ['a cooldown of 5', { cooldown_weeks: 5 }],
      ['nothing to change', {}],
    ])('refuses %s as validation_failed', async (_, args) => {
      const { w } = await cycling();
      expect(await options(w, args)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });
  });

  describe('cycle.set_description', () => {
    it('stores the text as written, and writes nothing for the text it has', async () => {
      const { w, current } = await cycling();
      const args = { cycle_id: current.id, description: '## Goal\n\nShip it' };
      expect(await run(w, w.owner, 'cycle.set_description', args)).toMatchObject({ status: 'applied' });
      const [row] = await database.db.select().from(cycle).where(eq(cycle.id, current.id));
      expect(row?.description).toBe(args.description);
      const seq = await lastSeq(w);
      await run(w, w.owner, 'cycle.set_description', args);
      expect(await lastSeq(w)).toBe(seq);
      expect(await run(w, w.member, 'cycle.set_description', args)).toMatchObject({ code: 'forbidden' });
    });
  });

  describe('cycle.set_dates', () => {
    const setDates = (w: World, cycleId: string, startsOn: string, endsOn: string) =>
      run(w, w.owner, 'cycle.set_dates', { cycle_id: cycleId, starts_on: startsOn, ends_on: endsOn });

    it('gives a cycle that has not started new dates and moves the ones after it along', async () => {
      const { w, next } = await cycling();
      expect(await setDates(w, next.id, '2027-01-04', '2027-01-20')).toMatchObject({ status: 'applied' });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2027-01-04', '2027-01-20'],
        [3, '2027-01-25', '2027-02-07'],
      ]);
    });

    it('keeps the dates set by hand when the length changes, and moves them only when they would overlap', async () => {
      const { w, later } = await cycling();
      await setDates(w, later.id, '2027-02-01', '2027-02-10');
      await settings(w, { cycle_length_weeks: 1 });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-27'],
        [2, '2026-12-28', '2027-01-03'],
        [3, '2027-02-01', '2027-02-10'],
      ]);
      // The cycle before grows past it: it follows, and stays as long as it was.
      const [, next] = await cyclesOf(w.teamId);
      await setDates(w, next?.id ?? '', '2026-12-28', '2027-02-03');
      expect((await dates(w.teamId))[2]).toEqual([3, '2027-02-04', '2027-02-13']);
    });

    it.each([
      ['a first day that has come', '2026-12-16', '2026-12-30'],
      ['an overlap with the cycle before', '2026-12-27', '2027-01-10'],
      ['a first day more than two years ahead', '9999-12-20', '9999-12-31'],
    ])('refuses %s as invalid_cycle', async (_, startsOn, endsOn) => {
      const { w, next } = await cycling();
      expect(await setDates(w, next.id, startsOn, endsOn)).toMatchObject({ status: 'rejected', code: 'invalid_cycle' });
    });

    it('refuses the running cycle as invalid_cycle, and dates the wrong way round or too long', async () => {
      const { w, current, next } = await cycling();
      expect(await setDates(w, current.id, '2027-03-01', '2027-03-14')).toMatchObject({ code: 'invalid_cycle' });
      expect(await setDates(w, next.id, '2027-01-10', '2027-01-04')).toMatchObject({ code: 'validation_failed' });
      expect(await setDates(w, next.id, '2027-01-04', '2027-03-01')).toMatchObject({ code: 'validation_failed' });
    });
  });

  describe('cycle.end', () => {
    const end = (w: World, cycleId: string, userId = w.owner) => run(w, userId, 'cycle.end', { cycle_id: cycleId });

    it('makes yesterday the last day, starts the next cycle today and moves the unfinished issues', async () => {
      const { w, current, next } = await cycling();
      const project = await createProject(database.db, { teamId: w.teamId });
      const open = await createIssue(database.db, { projectId: project.id, cycleId: current.id });
      const done = await createIssue(database.db, { projectId: project.id, cycleId: current.id, status: 'done' });

      expect(await end(w, current.id)).toMatchObject({ status: 'applied' });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-15'],
        [2, '2026-12-16', '2027-01-03'],
        [3, '2027-01-04', '2027-01-17'],
        [4, '2027-01-18', '2027-01-31'],
      ]);
      const rows = await database.db.select().from(issue).where(eq(issue.projectId, project.id));
      expect(rows.find((row) => row.id === open.id)?.cycleId).toBe(next.id);
      expect(rows.find((row) => row.id === done.id)?.cycleId).toBe(current.id);
      const events = await database.db
        .select()
        .from(activityEvent)
        .where(and(eq(activityEvent.issueId, open.id), eq(activityEvent.kind, 'cycle_rollover')));
      expect(events).toMatchObject([
        { kind: 'cycle_rollover', actorId: w.owner, data: { from: current.id, to: next.id } },
      ]);
    });

    it('leaves archived and trashed issues in the ended cycle', async () => {
      const { w, current } = await cycling();
      const project = await createProject(database.db, { teamId: w.teamId });
      const at = new Date('2026-12-15T10:00:00.000Z');
      const archived = await createIssue(database.db, { projectId: project.id, cycleId: current.id, archivedAt: at });
      const trashed = await createIssue(database.db, {
        projectId: project.id,
        cycleId: current.id,
        deletedAt: at,
        deletedBy: w.owner,
      });

      expect(await end(w, current.id)).toMatchObject({ status: 'applied' });
      const rows = await database.db.select().from(issue).where(eq(issue.projectId, project.id));
      expect(rows.find((row) => row.id === archived.id)?.cycleId).toBe(current.id);
      expect(rows.find((row) => row.id === trashed.id)?.cycleId).toBe(current.id);
    });

    it('waits out the cooldown before the next cycle starts', async () => {
      const { w, current } = await cycling();
      await options(w, { cooldown_weeks: 1 });
      expect(await end(w, current.id)).toMatchObject({ status: 'applied' });
      expect(await dates(w.teamId)).toEqual([
        [1, '2026-12-14', '2026-12-15'],
        [2, '2026-12-28', '2027-01-10'],
        [3, '2027-01-18', '2027-01-31'],
      ]);
    });

    it('keeps the last day of a next cycle with hand-set dates, or its length when the day is too far', async () => {
      const near = await cycling();
      await run(near.w, near.w.owner, 'cycle.set_dates', {
        cycle_id: near.next.id,
        starts_on: '2027-01-04',
        ends_on: '2027-01-20',
      });
      await end(near.w, near.current.id);
      expect((await dates(near.w.teamId))[1]).toEqual([2, '2026-12-16', '2027-01-20']);

      const far = await cycling();
      await run(far.w, far.w.owner, 'cycle.set_dates', {
        cycle_id: far.next.id,
        starts_on: '2027-03-01',
        ends_on: '2027-04-25',
      });
      await end(far.w, far.current.id);
      // 56 days, as long as it was set, not 131.
      expect((await dates(far.w.teamId))[1]).toEqual([2, '2026-12-16', '2027-02-09']);
    });

    it('never makes the next cycle longer than 56 days', async () => {
      const w = await world();
      await settings(w, { cycles_enabled: true, cycle_length_weeks: 8 });
      const [current] = await cyclesOf(w.teamId);
      await end(w, current?.id ?? '');
      // A full 8 weeks from Monday 12-21 would end on 02-14, 61 days from today.
      expect((await dates(w.teamId)).slice(0, 2)).toEqual([
        [1, '2026-12-14', '2026-12-15'],
        [2, '2026-12-16', '2027-02-07'],
      ]);
    });

    it('refuses a cycle that is not running, one on its first day, and a member', async () => {
      const { w, current, next } = await cycling();
      expect(await end(w, next.id)).toMatchObject({ status: 'rejected', code: 'invalid_cycle' });
      expect(await end(w, current.id, w.member)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      clock.pin('2026-12-14');
      try {
        expect(await end(w, current.id)).toMatchObject({ status: 'rejected', code: 'invalid_cycle' });
      } finally {
        clock.pin(TODAY);
      }
    });
  });

  describe('turning cycles on again with a hand-set cycle that holds an issue', () => {
    it('makes it the current one and no longer counts its dates as set by hand', async () => {
      const { w, next } = await cycling();
      await run(w, w.owner, 'cycle.set_dates', { cycle_id: next.id, starts_on: '2027-03-01', ends_on: '2027-03-14' });
      const project = await createProject(database.db, { teamId: w.teamId });
      await createIssue(database.db, { projectId: project.id, cycleId: next.id });
      await settings(w, { cycles_enabled: false });
      clock.pin('2027-01-05');
      try {
        await settings(w, { cycles_enabled: true });
      } finally {
        clock.pin(TODAY);
      }
      const [row] = await database.db.select().from(cycle).where(eq(cycle.id, next.id));
      expect(row).toMatchObject({ startsOn: '2027-01-04', endsOn: '2027-01-17', datesManual: false });
    });
  });

  describe('auto-add', () => {
    async function withIssue(autoAdd: boolean, status: 'todo' | 'in_progress' = 'todo') {
      const { w, current } = await cycling();
      if (autoAdd) await options(w, { auto_add: true });
      const project = await createProject(database.db, { teamId: w.teamId });
      const made = await createIssue(database.db, { projectId: project.id, status });
      return { w, current, project, made };
    }
    const cycleOf = async (issueId: string) =>
      (await database.db.select().from(issue).where(eq(issue.id, issueId)))[0]?.cycleId;

    it('adds an issue to the running cycle when it starts, with its own entry', async () => {
      const { w, current, made } = await withIssue(true);
      await run(w, w.owner, 'issue.set_status', { issue_id: made.id, status: 'in_progress' });
      expect(await cycleOf(made.id)).toBe(current.id);
      const events = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, made.id));
      expect(events.map((event) => event.kind).sort()).toEqual(['cycle_changed', 'issue_created', 'status_changed']);
    });

    it('adds an issue created as started', async () => {
      const { w, current, project } = await withIssue(true);
      const id = uuid7();
      await run(w, w.owner, 'issue.create', { id, project_id: project.id, title: 'Now', status: 'in_review' });
      expect(await cycleOf(id)).toBe(current.id);
    });

    it('adds nothing with auto-add off, for a status that is not active, or one that already was', async () => {
      const off = await withIssue(false);
      await run(off.w, off.w.owner, 'issue.set_status', { issue_id: off.made.id, status: 'in_progress' });
      expect(await cycleOf(off.made.id)).toBeNull();

      const done = await withIssue(true);
      await run(done.w, done.w.owner, 'issue.set_status', { issue_id: done.made.id, status: 'done' });
      expect(await cycleOf(done.made.id)).toBeNull();

      // Taken out of the cycle while in progress: moving on to review doesn't put it back.
      const running = await withIssue(true, 'in_progress');
      await run(running.w, running.w.owner, 'issue.set_status', { issue_id: running.made.id, status: 'in_review' });
      expect(await cycleOf(running.made.id)).toBeNull();
    });
  });
});
