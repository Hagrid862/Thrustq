import { NAME_MAX_LENGTH, personNameSchema } from '@thrustq/shared';
import type { SyncEngine } from '../sync/engine';
import { nameProblem, type RenameOutcome } from '../workspace/rename-workspace';

/**
 * Sets the person's own display name with the `user.set_name` mutation (needs a connection) and waits for the server's
 * answer, like the other renames. The name is checked first: `personNameSchema` also refuses a second line. Never throws.
 */
export async function setOwnName(engine: Pick<SyncEngine, 'mutate'>, input: string): Promise<RenameOutcome> {
  const parsed = personNameSchema.safeParse(input);
  if (!parsed.success) return { kind: 'invalid-name', reason: nameProblem(input) ?? 'unusable' };
  const name = parsed.data;
  try {
    const { settled } = await engine.mutate('user.set_name', { name });
    const outcome = await settled;
    switch (outcome.status) {
      case 'applied':
        return { kind: 'renamed', name };
      case 'elsewhere':
        return { kind: 'elsewhere' };
      case 'rejected':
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
export function setNameMessage(outcome: RenameOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-name':
      if (outcome.reason === 'empty') return 'Enter your name.';
      if (outcome.reason === 'too-long') return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
      return "This name can't be used. Enter a different one.";
    case 'failed':
      return "Couldn't save your name. Try again.";
    default:
      return undefined;
  }
}
