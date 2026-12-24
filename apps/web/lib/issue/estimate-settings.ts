/**
 * What the team settings send for estimates (#702): the online `team.set_estimate_scale`, and the line for a change the
 * server didn't apply. Apart from `estimate.ts` so that a screen that only reads estimates is not counted as one that
 * sends an online-only mutation (`connection-guard.source.test.ts`).
 */
import type { EstimateScale } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

/** `null` when nothing is to be said: applied, or applied from another tab. Never throws. */
export async function setEstimateScale(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  scale: EstimateScale,
): Promise<{ applied: boolean; problem: string | null }> {
  const failed = { applied: false, problem: 'Couldn’t change the estimates. Try again.' };
  try {
    const sent = await engine.mutate('team.set_estimate_scale', { team_id: teamId, scale });
    const outcome: MutationOutcome = await sent.settled;
    if (outcome.status === 'applied') return { applied: true, problem: null };
    if (outcome.status === 'elsewhere') return { applied: false, problem: null };
    if (outcome.status === 'rejected' && outcome.code === 'forbidden') {
      return { applied: false, problem: 'Only owners and admins can change estimates.' };
    }
    return failed;
  } catch {
    return failed;
  }
}
