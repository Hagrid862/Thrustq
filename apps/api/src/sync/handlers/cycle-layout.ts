import { addDays, CYCLE_UPCOMING_COUNT, type CycleSettings, currentCycleDates, nextCycleDates } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import { cycle, issue } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { dropFavoritesOf } from './favorite.js';

// Where a team's cycles are, kept in one place (docs/product/cycles.md). The handlers of `team.set_cycle_settings` use
// it, and the scheduler of #425 uses it when a cycle ends. Every function here must run under the team row's lock
// (`lockVisibleTeam`, or `for no key update` on the team in a job): it numbers new cycles with `max(number) + 1` and
// lays out the ones that have not started, which two writers must not do at once.

type CycleRow = typeof cycle.$inferSelect;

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
 *   first start day after the one before. A new start day can leave a few days between the current cycle and the next;
 *   they belong to no cycle.
 * - With no current cycle (cycles were just turned on, or were off for a while) the first cycle that has not started
 *   becomes the current one, or a new one is made. It starts on the latest start day on or before today, but not
 *   before the day after the last past cycle ended, so cycles never overlap.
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
      await tx.update(cycle).set({ startsOn, endsOn }).where(eq(cycle.id, row.id));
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
    const dates = nextCycleDates(cursor, settings);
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
