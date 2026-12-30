'use client';

import { useCallback } from 'react';
import { announce, noteOwnChange } from '../announce';
import { safeReportError } from '../report-error';
import { Query, useStore } from '../store';
import type { MutationOutcome } from '../sync';
import { useConnectionGuard, useSyncEngine } from '../sync/provider';
import { claimRollbackNotices } from '../sync/rollbacks';
import { toast } from '../toast';
import { ARCHIVED_TEXT, changesArchived, skippedText } from './archived';
import { type BulkRequest, bulkNotice, refusedIssues } from './bulk';
import { issueKey } from './issue-key';

/** What the pickers and commands need to change several issues at once (#453). */
export type BulkChange = {
  /** Whether the person can change things now (the copy is confirmed and sync hasn't stopped); offline counts. */
  canEdit: boolean;
  /** `canEdit` and a connection: `issue.move` is online only. */
  online: boolean;
  /**
   * Sends the mutations as one step (`SyncEngine.mutateMany`: one store update, one queue write, one push), says
   * `announcement` once and, when some of them are refused, raises one notice for all of them. Returns `null` when
   * nothing was sent (nothing to change, sync isn't running, the queue write failed: toast), else `outcomes`: how each
   * mutation ended, in the order given, once they all have (the notice is already raised by then).
   */
  run: (requests: readonly BulkRequest[], announcement: string) => Promise<BulkSent | null>;
};

export type BulkSent = { outcomes: Promise<MutationOutcome[]> };

export function useBulkChange(): BulkChange {
  const engine = useSyncEngine();
  const store = useStore();
  const { canEdit, online } = useConnectionGuard();

  const run = useCallback(
    async (wanted: readonly BulkRequest[], announcement: string): Promise<BulkSent | null> => {
      if (!engine || wanted.length === 0) return null;
      // The IDs as the person sees them now, for the notice: a refusal rolls the change back, a move changes the ID.
      const query = new Query(store);
      // A project may have been archived since the picker or the step opened.
      const requests = wanted.filter(({ request }) => !changesArchived(query, request.name, request.args));
      const skipped =
        new Set(wanted.map(({ issueId }) => issueId)).size - new Set(requests.map(({ issueId }) => issueId)).size;
      if (requests.length === 0) {
        toast(ARCHIVED_TEXT);
        return null;
      }
      const keyOf = (issueId: string) => {
        const issue = query.row('issue', issueId);
        const project = issue && query.row('project', issue.project_id);
        return issue && project ? issueKey(project.prefix, issue) : 'an issue';
      };
      const issueIds = [...new Set(requests.map(({ issueId }) => issueId))];
      const keys = new Map(issueIds.map((issueId) => [issueId, keyOf(issueId)]));
      try {
        for (const issueId of issueIds) noteOwnChange(issueId);
        const handles = await engine.mutateMany(requests.map(({ request }) => request));
        // Claimed before the first push answer can come: the engine's own per-issue toasts stay quiet for these.
        const release = claimRollbackNotices(handles.map(({ mutationId }) => mutationId));
        announce(announcement);
        if (skipped > 0) toast(skippedText(skipped));
        const outcomes = Promise.all(handles.map((handle) => handle.settled)).then((outcomes) => {
          release();
          const notice = bulkNotice(
            issueIds.length,
            refusedIssues(
              requests.map(({ issueId }, index) => ({
                issueId,
                key: keys.get(issueId) ?? 'an issue',
                outcome: outcomes[index] as MutationOutcome,
              })),
            ),
          );
          if (notice) toast(notice, { kind: 'rollback' });
          return outcomes;
        });
        return { outcomes };
      } catch (error) {
        safeReportError(error);
        toast('Couldn’t save your change.', { kind: 'rollback' });
        return null;
      }
    },
    [engine, store],
  );

  return { canEdit, online, run };
}
