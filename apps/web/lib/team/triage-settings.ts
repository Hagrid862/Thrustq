/**
 * What the team settings send for the triage queue and the SLA rules (#708): the online `team.set_triage` and
 * `team.set_sla_rules`, and the line for a change the server didn't apply.
 */
import { type IssuePriority, type MutationArgs, SLA_HOURS_MAX } from '@thrustq/shared';
import type { SyncEngine } from '../sync';

/** The rules a change carries; one left out keeps its value, `null` turns it off. */
export type SlaRulesChange = Omit<MutationArgs<'team.set_sla_rules'>, 'team_id'>;

export type RuledPriority = Exclude<IssuePriority, 'none'>;

const HOURS = [4, 8, 24, 48, 72, 168, 336, 720].filter((hours) => hours <= SLA_HOURS_MAX);

export function hoursLabel(hours: number | null): string {
  if (hours === null) return 'No SLA';
  if (hours % 168 === 0) return hours === 168 ? '1 week' : `${hours / 168} weeks`;
  if (hours % 24 === 0) return hours === 24 ? '1 day' : `${hours / 24} days`;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** `No SLA`, then the usual times. */
export const HOUR_ITEMS: readonly { value: string; label: string }[] = [
  { value: 'off', label: hoursLabel(null) },
  ...HOURS.map((hours) => ({ value: String(hours), label: hoursLabel(hours) })),
];

async function send<N extends 'team.set_triage' | 'team.set_sla_rules'>(
  engine: Pick<SyncEngine, 'mutate'>,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  const failed = 'Couldn’t change the setting. Try again.';
  try {
    const outcome = await (await engine.mutate(name, args)).settled;
    if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
    return outcome.status === 'rejected' && outcome.code === 'forbidden'
      ? 'Only owners and admins can change this.'
      : failed;
  } catch {
    return failed;
  }
}

/** Sends it and waits for the server's answer. `null` when it was applied, else what to say. Never throws. */
export const setTriage = (engine: Pick<SyncEngine, 'mutate'>, teamId: string, enabled: boolean) =>
  send(engine, 'team.set_triage', { team_id: teamId, enabled });

/** As `setTriage`. */
export const setSlaRules = (engine: Pick<SyncEngine, 'mutate'>, teamId: string, change: SlaRulesChange) =>
  send(engine, 'team.set_sla_rules', { team_id: teamId, ...change });
