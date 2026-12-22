'use client';

import { useCallback, useRef, useState } from 'react';
import { ARCHIVED_TEXT, skippedText } from '../issue/archived';
import { assigneeRequests, bulkAnnouncement } from '../issue/bulk';
import { assigneeChangeText } from '../issue/change-announcement';
import { useEditableIssueIds, useIssueArchived } from '../issue/use-archived';
import { useBulkChange } from '../issue/use-bulk-change';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useShortcut } from '../shortcuts/hooks';
import { personLabel, Query, useIssue, useProjectViewers, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';

const NO_IDS: readonly string[] = [];

/** The pickers a row opens (F8): status `S`, priority `P`, assignee `A`, labels `L`. */
export type RowPicker = 'status' | 'priority' | 'assignee' | 'labels';

type Options = {
  /** The keyboard-selected row, which the keys act on. `null` for none. */
  selectedId: string | null;
  /** Puts focus on the selected row first, so the browser scrolls it into view before a picker opens beside it. */
  reveal: () => void;
  /** The assignee and labels cells are hidden (phones): their pickers would anchor to nothing, so `A` and `L` decline. */
  cellsHidden?: boolean;
  /** The list has no assignee cell (My issues, F10): the picker would anchor to nothing, so `A` declines. */
  assigneeHidden?: boolean;
  /** `false` stops every key: a board card is picked up (#191). */
  enabled?: boolean;
  /**
   * Bulk edit (#453): the marked issues, in reading order. While there are any the keys act on them, not on the selected row
   * (which still is where a picker opens), and a mouse click on a cell of a marked row does too.
   */
  markedIds?: readonly string[];
};

/** The picker that is open: whose row it hangs from, and which issues a pick changes (`null`: that row's issue only). */
export type OpenRowPicker = { issueId: string; picker: RowPicker; targets: readonly string[] | null };

/**
 * `S P A L I` on the selected row of a list (F8, #109), the same keys and rules as the issue view's properties. The
 * pickers are controlled from here, one open at a time: the key opens one on the selected row, a click on a cell opens
 * it on that cell's row. The keys decline when the person can't change anything (sync stopped, no copy yet) and `I`
 * when it would do nothing, so the browser and other handlers still get them.
 */
export function useRowShortcuts({
  selectedId,
  reveal,
  cellsHidden = false,
  assigneeHidden = false,
  enabled: active = true,
  markedIds = NO_IDS,
}: Options) {
  const [open, setOpen] = useState<OpenRowPicker | null>(null);
  const { canEdit, mutate } = useIssueMutation();
  const bulk = useBulkChange();
  const store = useStore();
  // A bulk change leaves out the issues of archived projects: they are read-only.
  const targets = useEditableIssueIds(markedIds);
  const selectedArchived = useIssueArchived(selectedId);
  // The latest marks for the mouse's `setPickerOpen`, which stays the same function for the life of the hook.
  const marks = useRef<readonly string[]>(targets);
  marks.current = targets;
  const skipped = markedIds.length - targets.length;
  const skippedNow = useRef(skipped);
  skippedNow.current = skipped;
  const myId = useSyncIdentity()?.userId;
  const selected = useIssue(selectedId);
  // Who can be assigned is the selected issue's project: a list of My issues or a team spans several.
  const viewers = useProjectViewers(selected?.project_id ?? '');

  const bulkMode = markedIds.length > 0;
  // With marked issues the picker hangs from the selected row (or the first marked one) and changes them all.
  const anchorId = selectedId ?? markedIds[0] ?? null;
  // Nothing the keys would act on can be changed: they say why.
  const readOnly = bulkMode ? targets.length === 0 : selectedArchived;
  const toggle = (picker: RowPicker) => () => {
    if (!anchorId) return false;
    if (readOnly) {
      toast(ARCHIVED_TEXT);
      return;
    }
    reveal();
    if (bulkMode && skipped > 0) toast(skippedText(skipped));
    setOpen((current) =>
      current?.issueId === anchorId && current.picker === picker
        ? null
        : { issueId: anchorId, picker, targets: bulkMode ? targets : null },
    );
  };
  const enabled = active && canEdit && anchorId !== null;
  useShortcut('issue.set-status', toggle('status'), { enabled });
  useShortcut('issue.set-priority', toggle('priority'), { enabled });
  useShortcut('issue.assign', toggle('assignee'), { enabled: enabled && !cellsHidden && !assigneeHidden });
  useShortcut('issue.add-labels', toggle('labels'), { enabled: enabled && !cellsHidden });

  const canAssignMe =
    enabled &&
    !!myId &&
    (bulkMode || (!!selected && selected.assignee_id !== myId && viewers.some((user) => user.id === myId)));
  useShortcut(
    'issue.assign-to-me',
    () => {
      if (!canAssignMe || !myId) return false;
      if (readOnly) {
        toast(ARCHIVED_TEXT);
        return;
      }
      if (bulkMode) {
        // Everyone who is not you yet; the server refuses a project you can't see, per issue (one notice).
        const query = new Query(store);
        const issues = targets.flatMap((id) => query.row('issue', id) ?? []);
        const me = viewers.find((user) => user.id === myId) ?? query.row('user', myId);
        const requests = assigneeRequests(issues, myId);
        if (requests.length === 0) return false;
        void bulk.run(requests, bulkAnnouncement(assigneeChangeText(me ? personLabel(me) : null), issues.length));
        if (skipped > 0) toast(skippedText(skipped));
        return true;
      }
      if (!selectedId) return false;
      const me = viewers.find((user) => user.id === myId);
      void mutate(
        'issue.set_assignee',
        { issue_id: selectedId, assignee_id: myId },
        assigneeChangeText(me ? personLabel(me) : null),
      );
    },
    { enabled: canAssignMe },
  );

  /** A picker opened or closed by the mouse, or closed by `Esc` or a pick. */
  const setPickerOpen = useCallback((issueId: string, picker: RowPicker, next: boolean) => {
    if (next && skippedNow.current > 0 && marks.current.includes(issueId)) toast(skippedText(skippedNow.current));
    setOpen((current) => {
      // A cell of a marked row changes every marked issue, one of any other row only its own.
      if (next) return { issueId, picker, targets: marks.current.includes(issueId) ? marks.current : null };
      return current?.issueId === issueId && current.picker === picker ? null : current;
    });
  }, []);

  return { open, setPickerOpen };
}
