/**
 * What the team settings send for cycles (#426): the online `team.set_cycle_settings` and `cycle.rename`, and the line
 * for a change the server didn't apply. Apart from `cycles.ts` (which the cycle pages read) so that a screen that only
 * reads cycles is not counted as one that sends an online-only mutation (`connection-guard.source.test.ts`).
 */
import type { MutationArgs } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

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
