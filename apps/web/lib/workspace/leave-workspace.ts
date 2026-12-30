import type { SyncEngine } from '../sync/engine';

export type LeaveOutcome =
  /** The server applied it. The pull that follows is refused, and the local copy goes with it. */
  | { kind: 'left' }
  /** The only owner can't leave (D10). */
  | { kind: 'last-owner' }
  /** Another tab sent it and the result is that tab's to show. */
  | { kind: 'elsewhere' }
  | { kind: 'failed' };

/**
 * Leaves the workspace with the `workspace.leave` mutation (#700, needs a connection) and waits for the server. Then it
 * pulls at once: the answer is `404 not_found`, which deletes the local copy and goes to the start page
 * (`SyncProvider`). Never throws.
 */
export async function leaveWorkspace(engine: Pick<SyncEngine, 'mutate' | 'pull'>): Promise<LeaveOutcome> {
  try {
    const { settled } = await engine.mutate('workspace.leave', {});
    const outcome = await settled;
    if (outcome.status === 'applied') {
      void engine.pull();
      return { kind: 'left' };
    }
    if (outcome.status === 'elsewhere') return { kind: 'elsewhere' };
    if (outcome.status === 'rejected' && outcome.code === 'last_owner') return { kind: 'last-owner' };
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

export function leaveMessage(outcome: LeaveOutcome): string | undefined {
  if (outcome.kind === 'last-owner') return 'A workspace needs at least one owner. Make someone else an owner first.';
  if (outcome.kind === 'failed') return 'Couldn’t leave the workspace. Try again.';
  return undefined;
}
