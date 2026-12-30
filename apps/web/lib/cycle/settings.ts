/**
 * What the team settings send for cycles (#426): the online `team.set_cycle_settings` and `cycle.rename`, and the line
 * for a change the server didn't apply. Apart from `cycles.ts` (which the cycle pages read) so that a screen that only
 * reads cycles is not counted as one that sends an online-only mutation (`connection-guard.source.test.ts`).
 */
import type { MutationArgs } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

/** The settings a change carries; one left out keeps its value (`team.set_cycle_settings`). */
export type CycleSettingsChange = Omit<MutationArgs<'team.set_cycle_settings'>, 'team_id'>;

/** The settings a `team.set_cycle_options` carries; one left out keeps its value. */
export type CycleOptionsChange = Omit<MutationArgs<'team.set_cycle_options'>, 'team_id'>;

export type CycleSettingsOutcome =
  | { kind: 'applied' }
  | { kind: 'invalid' }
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

/** Sends the online `team.set_cycle_options` (owners only): the cooldown and auto-add. Never throws. */
export async function setCycleOptions(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  options: CycleOptionsChange,
): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('team.set_cycle_options', { team_id: teamId, ...options }));
}

/** Gives a cycle that has not started new dates (`cycle.set_dates`, owners, online). Never throws. */
export async function setCycleDates(
  engine: Pick<SyncEngine, 'mutate'>,
  cycleId: string,
  dates: { starts_on: string; ends_on: string },
): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('cycle.set_dates', { cycle_id: cycleId, ...dates }));
}

/** Ends the running cycle early (`cycle.end`, owners, online). Never throws. */
export async function endCycle(engine: Pick<SyncEngine, 'mutate'>, cycleId: string): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('cycle.end', { cycle_id: cycleId }));
}

/** Writes a cycle's description (`cycle.set_description`, owners, online). Never throws. */
export async function setCycleDescription(
  engine: Pick<SyncEngine, 'mutate'>,
  cycleId: string,
  description: string,
): Promise<CycleSettingsOutcome> {
  return outcomeOf(() => engine.mutate('cycle.set_description', { cycle_id: cycleId, description }));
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
    if (outcome.status === 'rejected' && outcome.code === 'invalid_cycle') return { kind: 'invalid' };
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

const FAILED = {
  settings: 'Couldn’t change the cycle settings. Try again.',
  name: 'Couldn’t rename the cycle. Try again.',
  dates: 'Couldn’t change the dates. Try again.',
  end: 'Couldn’t end the cycle. Try again.',
  description: 'Couldn’t save the description. Try again.',
} as const;

/** What `invalid_cycle` means for the two changes that can get it. */
const INVALID: Partial<Record<keyof typeof FAILED, string>> = {
  dates: 'These dates can’t be used. A cycle starts after today and after the cycle before it.',
  end: 'This cycle can’t be ended. It may be over already, or in its first day.',
};

/** The line for a change the server didn't apply. No blame, no exclamation mark (glossary). `null` when nothing is to be said. */
export function cycleFailureText(outcome: CycleSettingsOutcome, what: keyof typeof FAILED): string | null {
  switch (outcome.kind) {
    case 'applied':
    case 'elsewhere':
      return null;
    case 'not-owner':
      return 'Only owners and admins can change cycles.';
    case 'invalid':
      return INVALID[what] ?? FAILED[what];
    default:
      return FAILED[what];
  }
}
