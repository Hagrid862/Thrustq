/** What the team settings send for the team's statuses (#714), and the line for a change the server didn't apply. */
import type { MutationArgs } from '@thrustq/shared';
import type { SyncEngine } from '../sync';

type StatusMutation = 'team_status.create' | 'team_status.update' | 'team_status.delete' | 'team_status.reorder';

/** `null` when it was applied, or applied from another tab. Never throws. */
export async function sendStatusChange<N extends StatusMutation>(
  engine: Pick<SyncEngine, 'mutate'>,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  const failed = 'Couldn’t change the statuses. Try again.';
  try {
    const outcome = await (await engine.mutate(name, args)).settled;
    if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
    if (outcome.status !== 'rejected') return failed;
    if (outcome.code === 'status_name_taken') return 'The team has a status with this name already.';
    if (outcome.code === 'last_status') return 'A category keeps at least one status.';
    if (outcome.code === 'forbidden') return 'Only owners and admins can change statuses.';
    if (outcome.code === 'not_found') return 'That status was deleted meanwhile.';
    return failed;
  } catch {
    return failed;
  }
}
