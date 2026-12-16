/**
 * What the cycle screens decide from the synced rows, apart from React (#426, docs/product/cycles.md): where a cycle
 * is in time, how its dates read, which cycles an issue may be put in and what a refused change tells the person.
 * The dates are whole days in UTC (P1), so "today" is the UTC date, not the person's.
 */
import { cycleLabel, type SyncRow, utcDate } from '@thrustq/shared';

export type CycleStage = 'current' | 'upcoming' | 'past';

type Dated = Pick<SyncRow<'cycle'>, 'starts_on' | 'ends_on'>;

/** The UTC date of an instant in ms: what "today" means for a cycle. */
export const todayOf = (now: number): string => utcDate(new Date(now));

/** Running on `today` (the end day belongs to the cycle), not started yet, or over. ISO dates compare as strings. */
export function cycleStage(cycle: Dated, today: string): CycleStage {
  if (today < cycle.starts_on) return 'upcoming';
  return today > cycle.ends_on ? 'past' : 'current';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 14", with the year ("Jan 4, 2027") when it is not the year of `today`. No locale: the words are the app's English. */
export function shortDate(date: string, today: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const text = `${MONTHS[(month as number) - 1]} ${day}`;
  return year === Number(today.slice(0, 4)) ? text : `${text}, ${year}`;
}

/** "Dec 14 – Dec 27". */
export function cycleRange(cycle: Dated, today: string): string {
  return `${shortDate(cycle.starts_on, today)} – ${shortDate(cycle.ends_on, today)}`;
}

/** The cycles that are running or still to come, in date order (the list in team settings). */
export function liveCycles(cycles: readonly SyncRow<'cycle'>[], today: string): SyncRow<'cycle'>[] {
  return cycles.filter((cycle) => cycleStage(cycle, today) !== 'past');
}

/** The running cycle, if one runs on `today`: with days between two cycles (open point 1) there can be none. */
export function currentCycleOf(cycles: readonly SyncRow<'cycle'>[], today: string): SyncRow<'cycle'> | undefined {
  return cycles.find((cycle) => cycleStage(cycle, today) === 'current');
}

export type CycleGroups = {
  current: SyncRow<'cycle'>[];
  upcoming: SyncRow<'cycle'>[];
  past: SyncRow<'cycle'>[];
};

/**
 * A team's cycles as the Cycles page lists them (#427): the running one, the upcoming ones soonest first and the past
 * ones newest first, so the cycle you most likely want is at the top of each. `cycles` come in date order.
 */
export function groupCycles(cycles: readonly SyncRow<'cycle'>[], today: string): CycleGroups {
  const groups: CycleGroups = { current: [], upcoming: [], past: [] };
  for (const cycle of cycles) groups[cycleStage(cycle, today)].push(cycle);
  groups.past.reverse();
  return groups;
}

/**
 * The cycles an issue can be put in. P2 only asks for a cycle of the issue's team; the picker offers less, to keep to
 * what people plan with (docs/product/cycles.md, open point 11): the running and the upcoming cycles of a team that
 * has cycles turned on. A team with cycles off, or a cycle that is over, is not offered, though an issue that is
 * already in such a cycle keeps it and can leave it.
 */
export function offeredCycles(
  cycles: readonly SyncRow<'cycle'>[],
  enabled: boolean,
  today: string,
): SyncRow<'cycle'>[] {
  return enabled ? liveCycles(cycles, today) : [];
}

/** "Cycle 5 · Dec 14 – Dec 27", and "Current" after it for the running cycle: the picker's row and its accessible name. */
export function cycleOptionLabel(cycle: SyncRow<'cycle'>, today: string): string {
  const text = `${cycleLabel(cycle)} · ${cycleRange(cycle, today)}`;
  return cycleStage(cycle, today) === 'current' ? `${text} · Current` : text;
}

/** What a screen reader hears after the person's own change; `null` for "no cycle" (#389). */
export const cycleChangeText = (cycle: Pick<SyncRow<'cycle'>, 'number' | 'name'> | null) =>
  cycle === null ? 'Removed from cycle' : `Added to ${cycleLabel(cycle)}`;

/** The weekdays' names, Sunday first, as `cycle_start_weekday` counts them. */
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
