'use client';

import type { MutationArgs, MutationName } from '@thrustq/shared';
import { useCallback } from 'react';
import { safeReportError } from '../report-error';
import type { MutationHandle } from '../sync';
import { useSyncEngine, useSyncStatus } from '../sync/provider';
import { toast } from '../toast';

/** What the issue pickers need from the sync engine. */
export type IssueMutation = {
  /**
   * Whether the person can change things now: the copy is confirmed and sync hasn't stopped. Offline counts: an offline
   * mutation queues. The pickers are disabled while this is `false`.
   */
  canEdit: boolean;
  /** `canEdit` and a connection, for the mutations that are online-only (`label.create`, `issue.move`). */
  online: boolean;
  /**
   * Sends a mutation. The optimistic change is in the store before it returns; a refusal later is rolled back with a
   * toast by the engine. Returns `null` when nothing was sent (sync isn't running, or the queue write failed: toast).
   */
  mutate: <N extends MutationName>(name: N, args: MutationArgs<N>) => Promise<MutationHandle | null>;
};

/** The engine and the connection, for a picker that changes an issue. */
export function useIssueMutation(): IssueMutation {
  const engine = useSyncEngine();
  const { stopped, state } = useSyncStatus();
  const canEdit = engine !== null && stopped === null;
  const online = canEdit && state !== 'offline';

  const mutate = useCallback(
    async <N extends MutationName>(name: N, args: MutationArgs<N>): Promise<MutationHandle | null> => {
      if (!engine) return null;
      try {
        return await engine.mutate(name, args);
      } catch (error) {
        safeReportError(error);
        toast('Couldn’t save your change.', { kind: 'rollback' });
        return null;
      }
    },
    [engine],
  );

  return { canEdit, online, mutate };
}
