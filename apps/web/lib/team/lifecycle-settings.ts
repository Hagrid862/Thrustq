/**
 * What the team settings send for auto-close and auto-archive (#697): the online `team.set_lifecycle_settings`, and the
 * line for a change the server didn't apply.
 */
import { LIFECYCLE_MONTHS, type MutationArgs } from '@thrustq/shared';
import type { SyncEngine } from '../sync';

/** The settings a change carries; one left out keeps its value, `null` turns it off. */
export type LifecycleChange = Omit<MutationArgs<'team.set_lifecycle_settings'>, 'team_id'>;

/** `Off`, then the months the server takes. */
export const MONTH_ITEMS: readonly { value: string; label: string }[] = [
  { value: 'off', label: 'Off' },
  ...LIFECYCLE_MONTHS.map((months) => ({
    value: String(months),
    label: months === 1 ? 'After 1 month' : `After ${months} months`,
  })),
];

export const monthsLabel = (months: number | null): string =>
  MONTH_ITEMS.find((item) => item.value === String(months ?? 'off'))?.label ?? `After ${months} months`;

/** Sends it and waits for the server's answer. `null` when it was applied, else what to say. Never throws. */
export async function setLifecycleSettings(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  change: LifecycleChange,
): Promise<string | null> {
  const failed = 'Couldn’t change the setting. Try again.';
  try {
    const outcome = await (await engine.mutate('team.set_lifecycle_settings', { team_id: teamId, ...change })).settled;
    if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
    return outcome.status === 'rejected' && outcome.code === 'forbidden'
      ? 'Only owners and admins can change this.'
      : failed;
  } catch {
    return failed;
  }
}
