import { NAME_MAX_LENGTH, nameSchema } from '@thrustq/shared';
import type { SyncEngine } from '../sync/engine';

/** Every way renaming the workspace can end, as the settings page shows it. */
export type RenameOutcome =
  /** The server applied it. The new name reaches the local copy with the pull that follows. */
  | { kind: 'renamed'; name: string }
  /** Not a name, by our check or the server's. */
  | { kind: 'invalid-name'; reason: 'empty' | 'too-long' | 'unusable' }
  /** Refused with `forbidden`: the person is no longer an owner. */
  | { kind: 'not-owner' }
  /** Another tab sent it and the result is that tab's to show. The name arrives with the next pull. */
  | { kind: 'elsewhere' }
  /** Refused for another reason, dropped, or the queue could not be written. */
  | { kind: 'failed' };

/** Why a typed name is not a name, or `undefined` when it is one. Code points, as `nameSchema` counts them. */
export function nameProblem(input: string): 'empty' | 'too-long' | 'unusable' | undefined {
  if (nameSchema.safeParse(input).success) return undefined;
  const length = [...input.trim()].length;
  return length === 0 ? 'empty' : length > NAME_MAX_LENGTH ? 'too-long' : 'unusable';
}

/**
 * Renames the workspace with the `workspace.rename` mutation (owners only, needs a connection) and waits for the
 * server's answer: an online mutation has no optimistic effect, so the page shows what the server decided. The name
 * is checked first with the shared `nameSchema`. Never throws.
 */
export async function renameWorkspace(engine: Pick<SyncEngine, 'mutate'>, input: string): Promise<RenameOutcome> {
  const problem = nameProblem(input);
  if (problem) return { kind: 'invalid-name', reason: problem };
  const name = nameSchema.parse(input);
  try {
    const { settled } = await engine.mutate('workspace.rename', { name });
    const outcome = await settled;
    switch (outcome.status) {
      case 'applied':
        return { kind: 'renamed', name };
      case 'elsewhere':
        return { kind: 'elsewhere' };
      case 'rejected':
        if (outcome.code === 'forbidden') return { kind: 'not-owner' };
        if (outcome.code === 'validation_failed') return { kind: 'invalid-name', reason: 'unusable' };
        return { kind: 'failed' };
      default:
        return { kind: 'failed' };
    }
  } catch {
    return { kind: 'failed' };
  }
}

/** The message under the field or the button for an outcome that keeps the person on the form. */
export function renameMessage(outcome: RenameOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-name':
      if (outcome.reason === 'empty') return 'Enter a name for your workspace.';
      if (outcome.reason === 'too-long') return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
      return "This name can't be used. Enter a different one.";
    case 'not-owner':
      return 'Only owners and admins can rename the workspace.';
    case 'failed':
      return "Couldn't rename the workspace. Try again.";
    default:
      return undefined;
  }
}
