import {
  addDays,
  CYCLE_ACTIVE_STATUSES,
  CYCLE_MAX_DAYS,
  CYCLE_UPCOMING_COUNT,
  type CycleSettings,
  currentCycleDates,
  cycleEndsOn,
  daysBetween,
  type IssueStatus,
  nextCycleDates,
  onOrAfterWeekday,
  utcDate,
} from '@thrustq/shared';
import { and, asc, eq, gte, isNull, lt, lte, notInArray, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import { activityEvent, cycle, issue, project, team, writeTime } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { dropFavoritesOf } from './favorite.js';

// Where a team's cycles are, kept in one place (docs/product/cycles.md). The handlers of `team.set_cycle_settings` use
// it, and the scheduler of #425 uses it when a cycle ends. Every function here must run under the team row's lock
// (`lockVisibleTeam`, or `for no key update` on the team in a job): it numbers new cycles with `max(number) + 1` and
// lays out the ones that have not started, which two writers must not do at once.

type CycleRow = typeof cycle.$inferSelect;

/** A team's cycle settings as its row has them. */
export function cycleSettingsOf(row: {
  cycleLengthWeeks: number;
  cycleStartWeekday: number;
  cycleCooldownWeeks: number;
}): CycleSettings {
  return {
    lengthWeeks: row.cycleLengthWeeks,
    startWeekday: row.cycleStartWeekday,
    cooldownWeeks: row.cycleCooldownWeeks,
  };
}

export interface CycleTeam {
  readonly workspaceId: string;
  readonly teamId: string;
}

/**
 * Brings the team's cycles to "the current cycle and the next two", and lays out the cycles that have not started with
 * the team's current settings. `today` is a UTC date (`YYYY-MM-DD`).
 *
 * - A cycle that has started (today is in it, or it is past) is never touched: a new length or start day applies from
 *   the next cycle that has not started.
 * - Cycles that have not started keep their `id` and `number` and get new dates in number order, each beginning on the
 *   first start day after the one before and its cooldown. A new start day can leave a few days between the current
 *   cycle and the next; they belong to no cycle.
 * - A cycle whose dates an owner set by hand (`dates_manual`) keeps them. Only when the cycle before it has grown into
 *   them does it move on, to the day after, as long as it was.
 * - With no current cycle (cycles were just turned on, or were off for a while) the first cycle that has not started
 *   becomes the current one, or a new one is made. It starts on the latest start day on or before today, but not
 *   before the day after the last past cycle ended, so cycles never overlap. Dates an owner had set for it are replaced,
 *   and are no longer theirs (`dates_manual`).
 * - Then new cycles are added until two have not started. More than two, kept from before, stay.
 *
 * A call that finds everything in place writes nothing. Returns the ids it wrote.
 */
export async function layoutCycles(
  tx: Transaction,
  { workspaceId, teamId }: CycleTeam,
  settings: CycleSettings,
  today: string,
): Promise<string[]> {
  const rows = await tx.select().from(cycle).where(eq(cycle.teamId, teamId)).orderBy(cycle.number);
  const started = rows.filter((row) => row.startsOn <= today);
  const waiting = rows.filter((row) => row.startsOn > today);
  const running = started.find((row) => row.endsOn >= today);
  const lastEnd = started.reduce<string | null>(
    (end, row) => (end === null || row.endsOn > end ? row.endsOn : end),
    null,
  );
  let numbered = rows.reduce((max, row) => Math.max(max, row.number), 0);

  const written: string[] = [];
  const place = async (row: CycleRow | undefined, startsOn: string, endsOn: string) => {
    if (row) {
      if (row.startsOn === startsOn && row.endsOn === endsOn) return;
      // A hand-set cycle pulled back to be the current one loses that mark; one pushed on (`followingDates`) keeps it.
      const datesManual = row.datesManual && row.startsOn < startsOn;
      await tx.update(cycle).set({ startsOn, endsOn, datesManual }).where(eq(cycle.id, row.id));
      written.push(row.id);
      return;
    }
    const [created] = await tx
      .insert(cycle)
      .values({ workspaceId, teamId, number: ++numbered, startsOn, endsOn })
      .returning({ id: cycle.id });
    if (!created) throw new Error('Cycle insert returned no row');
    written.push(created.id);
  };

  let cursor: string;
  if (running) {
    cursor = running.endsOn;
  } else {
    const dates = currentCycleDates(today, settings);
    const startsOn = lastEnd !== null && lastEnd >= dates.startsOn ? addDays(lastEnd, 1) : dates.startsOn;
    await place(waiting.shift(), startsOn, dates.endsOn);
    cursor = dates.endsOn;
  }
  for (const row of waiting) {
    const dates = followingDates(row, cursor, settings);
    await place(row, dates.startsOn, dates.endsOn);
    cursor = dates.endsOn;
  }
  for (let count = waiting.length; count < CYCLE_UPCOMING_COUNT; count++) {
    const dates = nextCycleDates(cursor, settings);
    await place(undefined, dates.startsOn, dates.endsOn);
    cursor = dates.endsOn;
  }

  if (written.length > 0) await changes.upsert(tx, 'cycle', written);
  return written;
}

/** Where a cycle that has not started goes when the one before it ends on `previousEndsOn`. */
function followingDates(row: CycleRow, previousEndsOn: string, settings: CycleSettings) {
  if (!row.datesManual) return nextCycleDates(previousEndsOn, settings);
  if (row.startsOn > previousEndsOn) return { startsOn: row.startsOn, endsOn: row.endsOn };
  const startsOn = addDays(previousEndsOn, 1);
  return { startsOn, endsOn: addDays(startsOn, daysBetween(row.startsOn, row.endsOn)) };
}

/** Writes the dates of the cycles in `waiting`, which follow a cycle that ends on `previousEndsOn`, in number order. */
async function layOutAfter(
  tx: Transaction,
  waiting: readonly CycleRow[],
  previousEndsOn: string,
  settings: CycleSettings,
): Promise<string[]> {
  const written: string[] = [];
  let cursor = previousEndsOn;
  for (const row of waiting) {
    const dates = followingDates(row, cursor, settings);
    if (dates.startsOn !== row.startsOn || dates.endsOn !== row.endsOn) {
      await tx.update(cycle).set(dates).where(eq(cycle.id, row.id));
      written.push(row.id);
    }
    cursor = dates.endsOn;
  }
  return written;
}

/**
 * Moves the cycles after `after` along once an owner changed its dates, so they still follow it. Returns the ids it
 * wrote. Under the team row's lock, like `layoutCycles`.
 */
export async function moveCyclesAfter(
  tx: Transaction,
  teamId: string,
  after: Pick<CycleRow, 'number' | 'endsOn'>,
  settings: CycleSettings,
): Promise<string[]> {
  const rows = await tx.select().from(cycle).where(eq(cycle.teamId, teamId)).orderBy(cycle.number);
  const waiting = rows.filter((row) => row.number > after.number);
  const written = await layOutAfter(tx, waiting, after.endsOn, settings);
  if (written.length > 0) await changes.upsert(tx, 'cycle', written);
  return written;
}

/**
 * Ends the running cycle early: yesterday was its last day. Without a cooldown the next cycle starts today (see
 * `lastDayFromToday`); with a cooldown the next one comes after it, as usual. The cycles after it follow. Under the team
 * row's lock. The caller moves the unfinished issues (`moveUnfinishedIssues`) and checks that the cycle started before
 * today.
 */
export async function endCycleEarly(
  tx: Transaction,
  team: CycleTeam,
  settings: CycleSettings,
  running: CycleRow,
  today: string,
): Promise<void> {
  const endsOn = addDays(today, -1);
  await tx.update(cycle).set({ endsOn }).where(eq(cycle.id, running.id));
  const written = [running.id];

  const rows = await tx.select().from(cycle).where(eq(cycle.teamId, team.teamId)).orderBy(cycle.number);
  const waiting = rows.filter((row) => row.startsOn > today);
  let cursor = endsOn;
  const next = settings.cooldownWeeks ? undefined : waiting.shift();
  if (next) {
    cursor = lastDayFromToday(next, settings, today);
    await tx.update(cycle).set({ startsOn: today, endsOn: cursor }).where(eq(cycle.id, next.id));
    written.push(next.id);
  }
  written.push(...(await layOutAfter(tx, waiting, cursor, settings)));
  await changes.upsert(tx, 'cycle', written);
  await addUpcomingCycles(tx, team, settings, today);
}

/**
 * The last day of the cycle `next` when an early end makes it start today. It runs to the end of a full length from the
 * next start day, so it is never shorter than the team's cycles; only where that would pass `CYCLE_MAX_DAYS` (8-week
 * cycles) does it end a week sooner. One with dates set by hand keeps its last day, or its length where keeping the day
 * would pass `CYCLE_MAX_DAYS`.
 */
function lastDayFromToday(next: CycleRow, settings: CycleSettings, today: string): string {
  const fits = (endsOn: string) => daysBetween(today, endsOn) < CYCLE_MAX_DAYS;
  if (next.datesManual) {
    return fits(next.endsOn) ? next.endsOn : addDays(today, daysBetween(next.startsOn, next.endsOn));
  }
  const full = cycleEndsOn(onOrAfterWeekday(today, settings.startWeekday), settings.lengthWeeks);
  return fits(full) ? full : addDays(full, -7);
}

/**
 * Moves up to `limit` issues of the team's ended cycles that are not Done or Canceled to the first cycle that has not
 * ended, each with one `cycle_rollover` entry by `actorId`, and records the changes. Returns how many it moved. An issue
 * another transaction holds is left for the next call (`skip locked`). Archived and deleted issues stay where they are,
 * and so do the issues of archived projects. Under the team row's lock.
 */
export async function moveUnfinishedIssues(
  tx: Transaction,
  teamId: string,
  today: string,
  actorId: string,
  limit: number,
): Promise<number> {
  // The first cycle that has not ended: the running one, or in a gap the next to start. P3's "next cycle".
  const [target] = await tx
    .select({ id: cycle.id })
    .from(cycle)
    .where(and(eq(cycle.teamId, teamId), gte(cycle.endsOn, today)))
    .orderBy(asc(cycle.startsOn))
    .limit(1);
  if (!target) return 0;

  const stale = await tx
    .select({ id: issue.id, cycleId: issue.cycleId })
    .from(issue)
    .innerJoin(cycle, eq(cycle.id, issue.cycleId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(cycle.teamId, teamId),
        lt(cycle.endsOn, today),
        notInArray(issue.status, ['done', 'canceled', 'duplicate']),
        isNull(issue.archivedAt),
        isNull(issue.deletedAt),
        isNull(project.archivedAt),
      ),
    )
    .orderBy(asc(issue.id))
    .limit(limit)
    .for('update', { of: issue, skipLocked: true });
  if (stale.length === 0) return 0;

  const ids = stale.map((moved) => moved.id);
  await tx.update(issue).set({ cycleId: target.id }).where(isAnyUuid(issue.id, ids));
  // Read once and bound to every row: `writeTime`, the column's default, in each of hundreds of rows is slow.
  const { rows: clock } = await tx.execute<{ at: string }>(sql`select ${writeTime}::text as at`);
  const createdAt = sql`${clock[0]?.at}`;
  const events = await tx
    .insert(activityEvent)
    .values(
      stale.map((moved) => ({
        createdAt,
        issueId: moved.id,
        actorId,
        kind: 'cycle_rollover' as const,
        data: { from: moved.cycleId, to: target.id },
      })),
    )
    .returning({ id: activityEvent.id });
  await changes.upsert(tx, 'issue', ids);
  await changes.upsert(
    tx,
    'activity_event',
    events.map((event) => event.id),
  );
  return ids.length;
}

/**
 * The layout for a team that already has cycles on: the job, and a change of its settings. On a day that belongs to no
 * cycle, with cycles planned after it (a start day was changed and left days between two cycles, open point 1 of
 * cycles.md), `layoutCycles` would make that day's own cycle out of the next planned one and move its dates, and with it
 * the days people planned its issues by. So on such a day only the missing cycles are added, at the end. Returns the ids
 * it wrote. Under the team row's lock, like `layoutCycles`.
 */
export async function keepCyclesLaidOut(
  tx: Transaction,
  team: CycleTeam,
  settings: CycleSettings,
  today: string,
): Promise<string[]> {
  const rows = await tx
    .select({ startsOn: cycle.startsOn, endsOn: cycle.endsOn })
    .from(cycle)
    .where(eq(cycle.teamId, team.teamId));
  const running = rows.some((row) => row.startsOn <= today && row.endsOn >= today);
  const planned = rows.some((row) => row.startsOn > today);
  return !running && planned ? addUpcomingCycles(tx, team, settings, today) : layoutCycles(tx, team, settings, today);
}

/** Adds cycles after the last one until two have not started, and changes nothing that exists. */
async function addUpcomingCycles(
  tx: Transaction,
  { workspaceId, teamId }: CycleTeam,
  settings: CycleSettings,
  today: string,
): Promise<string[]> {
  const rows = await tx.select().from(cycle).where(eq(cycle.teamId, teamId)).orderBy(cycle.number);
  const waiting = rows.filter((row) => row.startsOn > today).length;
  if (waiting >= CYCLE_UPCOMING_COUNT) return [];
  let cursor = rows.reduce<string | null>((end, row) => (end === null || row.endsOn > end ? row.endsOn : end), null);
  if (cursor === null) return [];
  let numbered = rows.reduce((max, row) => Math.max(max, row.number), 0);
  const made: string[] = [];
  for (let count = waiting; count < CYCLE_UPCOMING_COUNT; count++) {
    const dates = nextCycleDates(cursor, settings);
    const [created] = await tx
      .insert(cycle)
      .values({ workspaceId, teamId, number: ++numbered, ...dates })
      .returning({ id: cycle.id });
    if (!created) throw new Error('Cycle insert returned no row');
    made.push(created.id);
    cursor = dates.endsOn;
  }
  await changes.upsert(tx, 'cycle', made);
  return made;
}

/**
 * Deletes the team's cycles that have not started and have no issue, and keeps the rest (P3: the current and past
 * cycles stay readable, and so does an upcoming one that already has issues). Returns the ids it deleted.
 */
export async function removeEmptyUpcomingCycles(tx: Transaction, teamId: string, today: string): Promise<string[]> {
  const rows = await tx.select().from(cycle).where(eq(cycle.teamId, teamId)).orderBy(cycle.number);
  const upcoming = rows.filter((row) => row.startsOn > today);
  if (upcoming.length === 0) return [];
  const used = new Set(
    (
      await tx
        .select({ cycleId: issue.cycleId })
        .from(issue)
        .where(
          isAnyUuid(
            issue.cycleId,
            upcoming.map((row) => row.id),
          ),
        )
    ).map((row) => row.cycleId),
  );
  const empty = upcoming.filter((row) => !used.has(row.id));
  if (empty.length === 0) return [];
  const deleted = await tx
    .delete(cycle)
    .where(
      isAnyUuid(
        cycle.id,
        empty.map((row) => row.id),
      ),
    )
    .returning();
  const favorites = await dropFavoritesOf(
    tx,
    'cycle',
    deleted.map((row) => row.id),
  );
  await changes.delete(tx, 'cycle', deleted);
  if (favorites.length > 0) await changes.delete(tx, 'favorite', favorites);
  return deleted.map((row) => row.id);
}

/**
 * The cycle an issue of `projectId` joins when its status goes from `from` (`null` for a new issue) to `to`: the running
 * one of its team, when the status becomes active and the team has cycles and auto-add on; else `null`. No lock: a
 * running cycle is never removed, and one that `cycle.end` closes meanwhile is rolled over by the cycle job.
 */
export async function cycleToJoin(
  { tx, now }: { readonly tx: Transaction; readonly now: Date },
  projectId: string,
  from: IssueStatus | null,
  to: IssueStatus,
): Promise<string | null> {
  const active = (status: IssueStatus) => CYCLE_ACTIVE_STATUSES.includes(status);
  if (!active(to) || (from !== null && active(from))) return null;
  const today = utcDate(now);
  const [running] = await tx
    .select({ id: cycle.id })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .innerJoin(cycle, eq(cycle.teamId, team.id))
    .where(
      and(
        eq(project.id, projectId),
        eq(team.cyclesEnabled, true),
        eq(team.cycleAutoAdd, true),
        lte(cycle.startsOn, today),
        gte(cycle.endsOn, today),
      ),
    )
    .limit(1);
  return running?.id ?? null;
}
