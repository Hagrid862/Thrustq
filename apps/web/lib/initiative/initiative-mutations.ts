/** The mutations of initiatives (#709) and what to tell the person when the server doesn't apply one. All are online. */
import type { MutationArgs, MutationName } from '@thrustq/shared';
import { mutationOutcome } from '../project/overview';
import type { MutationOutcome, SyncEngine } from '../sync';

export type InitiativeMutation = Extract<MutationName, `initiative.${string}` | `initiative_update.${string}`>;

/** What each one was doing, for "Couldn't …". */
const actions: Record<InitiativeMutation, string> = {
  'initiative.create': 'create the initiative',
  'initiative.update': 'save the change',
  'initiative.delete': 'delete the initiative',
  'initiative.subscribe': 'subscribe',
  'initiative.unsubscribe': 'unsubscribe',
  'initiative.add_project': 'add the project',
  'initiative.remove_project': 'remove the project',
  'initiative_update.create': 'post the update',
  'initiative_update.edit': 'save the update',
  'initiative_update.delete': 'delete the update',
};

/** `null` for an applied change, and for one another tab sent: its tab showed the notice. */
export function initiativeFailureText(outcome: MutationOutcome, name: InitiativeMutation): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    switch (outcome.code) {
      case 'not_found':
        return 'This no longer exists, or you can no longer see it.';
      case 'forbidden':
        return name === 'initiative.delete'
          ? 'Only its creator or a workspace owner can delete an initiative.'
          : 'You can’t change this.';
      case 'membership_invalid':
        return 'That person is no longer a member of the workspace.';
      case 'validation_failed':
        return 'Initiatives nest five levels deep at most, and none can be part of itself.';
      default:
        break;
    }
  }
  return `Couldn’t ${actions[name]}. Try again.`;
}

/** Sends one of the mutations and waits for the server: `null` when it was applied, else what to say. Never throws. */
export async function sendInitiativeMutation<N extends InitiativeMutation>(
  engine: Pick<SyncEngine, 'mutate'> | null,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  return initiativeFailureText(await mutationOutcome(engine, name, args), name);
}
