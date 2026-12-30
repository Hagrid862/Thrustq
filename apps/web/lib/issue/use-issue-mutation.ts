'use client';

import type { MutationArgs, MutationName } from '@thrustq/shared';
import { useCallback } from 'react';
import { announce, noteOwnChange } from '../announce';
import { safeReportError } from '../report-error';
import { Query, useStore } from '../store';
import type { MutationHandle } from '../sync';
import { useConnectionGuard, useSyncEngine } from '../sync/provider';
import { toast } from '../toast';
import { ARCHIVED_TEXT, changesArchived } from './archived';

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
   * toast by the engine. Returns `null` when nothing was sent (sync isn't running, the queue write failed, or the
   * change is to an issue of an archived project: toast).
   * `announcement` is what a screen reader hears once the change is accepted ("Status set to Done", #389), said in
   * the shell's polite live region. Pass it only for the person's own change, never for a poll or a sync.
   */
  mutate: <N extends MutationName>(
    name: N,
    args: MutationArgs<N>,
    announcement?: string,
    /** `over`: for a description save, the text it was typed on top of (`SyncEngine.mutate`). */
    options?: { over?: string },
  ) => Promise<MutationHandle | null>;
};

/** The engine and the connection, for a picker that changes an issue. */
export function useIssueMutation(): IssueMutation {
  const { canEdit, online } = useConnectionGuard();
  const mutate = useIssueMutate();
  return { canEdit, online, mutate };
}

/**
 * `mutate` alone, without following the sync status: for the rows of a long list, which would all be drawn again for
 * each push and pull. They ask `useCanEdit` whether they can change things.
 */
export function useIssueMutate(): IssueMutation['mutate'] {
  const engine = useSyncEngine();
  const store = useStore();

  return useCallback(
    async <N extends MutationName>(
      name: N,
      args: MutationArgs<N>,
      announcement?: string,
      options?: { over?: string },
    ): Promise<MutationHandle | null> => {
      // Closed: the copy went from under the page (a sign-out in another tab), and a field may still hand its text over
      // as it leaves. Nothing is saved, and there is nothing to report.
      if (!engine || engine.isClosed) return null;
      if (changesArchived(new Query(store), name, args)) {
        toast(ARCHIVED_TEXT);
        return null;
      }
      try {
        // Before the change reaches the store, so the issue view's pull announcer knows this one is already said.
        if (announcement && 'issue_id' in args && typeof args.issue_id === 'string') noteOwnChange(args.issue_id);
        const handle = await (options ? engine.mutate(name, args, options) : engine.mutate(name, args));
        if (announcement && handle) announce(announcement);
        return handle;
      } catch (error) {
        // Closed while the change was being written.
        if (engine.isClosed) return null;
        safeReportError(error);
        toast('Couldn’t save your change.', { kind: 'rollback' });
        return null;
      }
    },
    [engine, store],
  );
}
