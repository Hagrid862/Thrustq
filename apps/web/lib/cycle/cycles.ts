/**
 * What the cycle screens decide from the synced rows, apart from React (#426, docs/product/cycles.md): where a cycle
 * is in time, how its dates read, which cycles an issue may be put in and what a refused change tells the person.
 * The dates are whole days in UTC (P1), so "today" is the UTC date, not the person's.
 */
import { cycleLabel, type MutationArgs, type SyncRow, utcDate } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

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

/** The settings a change carries; one left out keeps its value (`team.set_cycle_settings`). */
export type CycleSettingsChange = Omit<MutationArgs<'team.set_cycle_settings'>, 'team_id'>;

export type CycleSettingsOutcome =
  | { kind: 'applied' }
  | { kind: 'elsewhere' }
  | { kind: 'not-owner' }
  | { kind: 'failed' };

/**
 * Sends the online `team.set_cycle_settings` (owners only) and waits for the server's answer: an online mutation has no
 * optimistic effect, so the page shows what the server decided. Never throws.
 */
export async function setCycleSettings(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  settings: CycleSettingsChange,
): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('team.set_cycle_settings', { team_id: teamId, ...settings }));
}

/** Renames a cycle (`cycle.rename`, owners, online); `null` removes the name. Never throws. */
export async function renameCycle(
  engine: Pick<SyncEngine, 'mutate'>,
  cycleId: string,
  name: string | null,
): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('cycle.rename', { cycle_id: cycleId, name }));
}

async function outcomeOf(send: () => Promise<{ settled: Promise<MutationOutcome> }>): Promise<CycleSettingsOutcome> {
  try {
    const outcome = await (await send()).settled;
    if (outcome.status === 'applied') return { kind: 'applied' };
    if (outcome.status === 'elsewhere') return { kind: 'elsewhere' };
    if (outcome.status === 'rejected' && outcome.code === 'forbidden') return { kind: 'not-owner' };
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** The line for a change the server didn't apply. No blame, no exclamation mark (glossary). `null` when nothing is to be said. */
export function cycleFailureText(outcome: CycleSettingsOutcome, what: 'settings' | 'name'): string | null {
  switch (outcome.kind) {
    case 'applied':
    case 'elsewhere':
      return null;
    case 'not-owner':
      return 'Only owners can change cycles.';
    default:
      return what === 'settings'
        ? 'Couldn’t change the cycle settings. Try again.'
        : 'Couldn’t rename the cycle. Try again.';
  }
}
