import type { SyncEngine } from '../sync/engine';

export type DeletionOutcome =
  /** The server applied it. The date reaches the local copy with the pull that follows. */
  | { kind: 'done' }
  /** Refused with `forbidden`: the person is no longer an owner. */
  | { kind: 'not-owner' }
  /** Refused because the typed name is not the workspace's (it may have been renamed just now). */
  | { kind: 'wrong-name' }
  | { kind: 'elsewhere' }
  | { kind: 'failed' };

type Engine = Pick<SyncEngine, 'mutate' | 'pull'>;

async function send(engine: Engine, mutate: () => ReturnType<Engine['mutate']>): Promise<DeletionOutcome> {
  try {
    const { settled } = await mutate();
    const outcome = await settled;
    if (outcome.status === 'applied') {
      void engine.pull();
      return { kind: 'done' };
    }
    if (outcome.status === 'elsewhere') return { kind: 'elsewhere' };
    if (outcome.status === 'rejected' && outcome.code === 'forbidden') return { kind: 'not-owner' };
    if (outcome.status === 'rejected' && outcome.code === 'validation_failed') return { kind: 'wrong-name' };
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** Schedules the workspace for deletion (#700). `name` is what the person typed. Needs a connection; never throws. */
export const deleteWorkspace = (engine: Engine, name: string) =>
  send(engine, () => engine.mutate('workspace.delete', { name }));

/** Takes a scheduled deletion back (#700). Needs a connection; never throws. */
export const restoreWorkspace = (engine: Engine) => send(engine, () => engine.mutate('workspace.restore', {}));

export function deletionMessage(outcome: DeletionOutcome, action: 'delete' | 'keep'): string | undefined {
  switch (outcome.kind) {
    case 'not-owner':
      return `Only owners can ${action} the workspace.`;
    case 'wrong-name':
      return 'That isn’t the workspace’s name.';
    case 'failed':
      return `Couldn’t ${action} the workspace. Try again.`;
    default:
      return undefined;
  }
}

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' });

/** The day a scheduled deletion takes effect, in the person's own time zone: "January 6, 2027". */
export const deletionDateText = (deleteAfter: string): string => date.format(new Date(deleteAfter));
