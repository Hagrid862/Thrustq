import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome, SyncEngine } from '../sync/engine';
import { deleteWorkspace, deletionMessage, restoreWorkspace } from './delete-workspace';
import { leaveMessage, leaveWorkspace } from './leave-workspace';

const engine = (outcome: MutationOutcome) => {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(outcome) }));
  const pull = vi.fn(async () => {});
  return { mutate, pull } as unknown as Pick<SyncEngine, 'mutate' | 'pull'> & { pull: typeof pull };
};
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;
const broken = {
  mutate: async () => {
    throw new Error('closed');
  },
  pull: async () => {},
} as unknown as Pick<SyncEngine, 'mutate' | 'pull'>;

describe('leaveWorkspace', () => {
  it.each([
    [{ status: 'applied', result: {} } as MutationOutcome, 'left', undefined],
    [{ status: 'elsewhere' } as MutationOutcome, 'elsewhere', undefined],
    [rejected('last_owner'), 'last-owner', 'A workspace needs at least one owner. Make someone else an owner first.'],
    [rejected('forbidden'), 'failed', 'Couldn’t leave the workspace. Try again.'],
  ])('reads %o as %s, and pulls only when the person left', async (answer, kind, message) => {
    const sync = engine(answer);
    const outcome = await leaveWorkspace(sync);
    expect(outcome).toEqual({ kind });
    expect(leaveMessage(outcome)).toBe(message);
    expect(sync.pull).toHaveBeenCalledTimes(kind === 'left' ? 1 : 0);
  });

  it('never throws', async () => {
    expect(await leaveWorkspace(broken)).toEqual({ kind: 'failed' });
  });
});

describe('deleteWorkspace and restoreWorkspace', () => {
  it.each([
    [{ status: 'applied', result: {} } as MutationOutcome, 'done', undefined],
    [{ status: 'elsewhere' } as MutationOutcome, 'elsewhere', undefined],
    [rejected('forbidden'), 'not-owner', 'Only owners can delete the workspace.'],
    [rejected('validation_failed'), 'wrong-name', 'That isn’t the workspace’s name.'],
    [{ status: 'dropped' } as MutationOutcome, 'failed', 'Couldn’t delete the workspace. Try again.'],
  ])('reads %o as %s', async (answer, kind, message) => {
    const outcome = await deleteWorkspace(engine(answer), 'Acme');
    expect(outcome).toEqual({ kind });
    expect(deletionMessage(outcome, 'delete')).toBe(message);
  });

  it('says "keep" for a restore, and never throws', async () => {
    const refused = await restoreWorkspace(engine(rejected('forbidden')));
    expect(deletionMessage(refused, 'keep')).toBe('Only owners can keep the workspace.');
    expect(await restoreWorkspace(broken)).toEqual({ kind: 'failed' });
  });
});
