import { z } from 'zod';

// Cycles (docs/product/cycles.md, decisions P1 to P3). A cycle belongs to one team, runs a whole number of weeks, and
// starts and ends on whole days in UTC. This file holds the settings' limits and the pure date arithmetic, so the API
// that creates cycles and any client that previews them agree on one rule.

export const CYCLE_LENGTH_WEEKS_MIN = 1;
export const CYCLE_LENGTH_WEEKS_MAX = 8;
/** What a new team gets before an owner chooses: two weeks, starting on Monday. */
export const CYCLE_DEFAULT_LENGTH_WEEKS = 2;
export const CYCLE_DEFAULT_START_WEEKDAY = 1;
/** The break after a cycle, in weeks: no cycle runs then. None unless an owner asks for it. */
export const CYCLE_COOLDOWN_WEEKS_MAX = 4;
/** The longest a cycle can be, also when an owner sets its dates by hand. */
export const CYCLE_MAX_DAYS = CYCLE_LENGTH_WEEKS_MAX * 7;
/**
 * The furthest ahead an owner can set a cycle's first day, in days (two years). A mistyped year would leave the team
 * without a current cycle, and one near 9999 has no dates for the cycles after it.
 */
export const CYCLE_DATES_MAX_DAYS_AHEAD = 730;
/** A status that says work is going on: with auto-add on, an issue that gets one joins the running cycle. */
export const CYCLE_ACTIVE_STATUSES: readonly string[] = ['in_progress', 'in_review'];
/** Thrustq keeps the current cycle and this many after it (P1). */
export const CYCLE_UPCOMING_COUNT = 2;

/** 1 to 8 weeks. */
export const cycleLengthWeeksSchema = z.int().min(CYCLE_LENGTH_WEEKS_MIN).max(CYCLE_LENGTH_WEEKS_MAX);

/** 0 (none) to 4 weeks. */
export const cycleCooldownWeeksSchema = z.int().min(0).max(CYCLE_COOLDOWN_WEEKS_MAX);

/** The day a cycle starts on: 0 is Sunday, 1 Monday, … 6 Saturday (`Date#getUTCDay`, PostgreSQL `extract(dow …)`). */
export const cycleStartWeekdaySchema = z.int().min(0).max(6);

export type CycleSettings = {
  readonly lengthWeeks: number;
  readonly startWeekday: number;
  /** Weeks without a cycle after each one; 0 when left out. */
  readonly cooldownWeeks?: number;
};

const DAY_MS = 86_400_000;

function toUtcMs(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  // Not `Date.UTC`: it reads the years 0 to 99 as 1900 to 1999.
  return new Date(0).setUTCFullYear(year as number, (month as number) - 1, day as number);
}

/** `YYYY-MM-DD` of an instant, in UTC. */
export function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/** The date `days` after `date` (before, when negative). */
export function addDays(date: string, days: number): string {
  return utcDate(new Date(toUtcMs(date) + days * DAY_MS));
}

/** 0 (Sunday) to 6 (Saturday). */
export function weekdayOf(date: string): number {
  return new Date(toUtcMs(date)).getUTCDay();
}

/** The first date on or after `date` that falls on `weekday`. */
export function onOrAfterWeekday(date: string, weekday: number): string {
  return addDays(date, (weekday - weekdayOf(date) + 7) % 7);
}

/** The last date on or before `date` that falls on `weekday`. */
export function onOrBeforeWeekday(date: string, weekday: number): string {
  return addDays(date, -((weekdayOf(date) - weekday + 7) % 7));
}

/** The last day of a cycle that starts on `startsOn`. The end day belongs to the cycle. */
export function cycleEndsOn(startsOn: string, lengthWeeks: number): string {
  return addDays(startsOn, lengthWeeks * 7 - 1);
}

/** The dates of a cycle that is already running on `today`: the latest start day on or before it, a full length long. */
export function currentCycleDates(today: string, settings: CycleSettings): { startsOn: string; endsOn: string } {
  const startsOn = onOrBeforeWeekday(today, settings.startWeekday);
  return { startsOn, endsOn: cycleEndsOn(startsOn, settings.lengthWeeks) };
}

/**
 * The dates of the cycle after one that ended on `previousEndsOn`: it starts on the first start day after it, and after
 * the cooldown when the team has one.
 */
export function nextCycleDates(previousEndsOn: string, settings: CycleSettings): { startsOn: string; endsOn: string } {
  const free = addDays(previousEndsOn, 1 + (settings.cooldownWeeks ?? 0) * 7);
  const startsOn = onOrAfterWeekday(free, settings.startWeekday);
  return { startsOn, endsOn: cycleEndsOn(startsOn, settings.lengthWeeks) };
}

/** The days from `from` to `to`: 0 for the same day. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** What people read for a cycle: its name, or "Cycle {number}" without one (docs/product/cycles.md, P1). */
export function cycleLabel(cycle: { readonly number: number; readonly name: string | null }): string {
  return cycle.name ?? `Cycle ${cycle.number}`;
}

/**
 * The line of a `cycle_rollover` Activity entry, without the person: the job moved the issue, nobody did (P3). `to` is
 * what people read for the cycle it moved to (`cycleLabel`), or `null` when the reader can't see it.
 */
export function cycleRolloverText(to: string | null): string {
  return `moved to ${to ?? 'the next cycle'} (rollover)`;
}
