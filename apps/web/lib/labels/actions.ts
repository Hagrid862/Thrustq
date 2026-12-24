import type { MutationArgs } from '@thrustq/shared';
import type { SyncEngine } from '../sync/engine';

type LabelMutation = 'label.create' | 'label.update' | 'label.delete' | 'label.merge';

/**
 * Sends a change of a label and waits for the server's answer. `null` when it was applied, else what to say in the
 * dialog that asked. Never throws.
 */
export async function sendLabelChange<N extends LabelMutation>(
  engine: Pick<SyncEngine, 'mutate'>,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  const failed = 'Couldn’t save the label. Try again.';
  try {
    const outcome = await (await engine.mutate(name, args)).settled;
    if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
    if (outcome.status !== 'rejected') return failed;
    if (outcome.code === 'label_name_taken') return 'A label or group with this name already exists.';
    if (outcome.code === 'forbidden') return 'Only owners and admins can do this.';
    if (outcome.code === 'invalid_label') {
      return name === 'label.update'
        ? 'Some issues already have a label of that group, possibly ones you can’t see or deleted ones.'
        : failed;
    }
    if (outcome.code === 'not_found') return 'That label or group was deleted meanwhile.';
    return failed;
  } catch {
    return failed;
  }
}
