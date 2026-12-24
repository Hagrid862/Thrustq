'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { issueOfItemKey, issuesOfItemKeys } from '../display/groups';
import { ARCHIVED_TEXT, skippedText } from '../issue/archived';
import { assigneeRequests, bulkAnnouncement } from '../issue/bulk';
import { assigneeChangeText } from '../issue/change-announcement';
import { useEditableIssueIds, useIssueArchived } from '../issue/use-archived';
import { useBulkChange } from '../issue/use-bulk-change';
import { useEstimateScale } from '../issue/use-estimate-scale';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { type SelectionColumns, sameThing } from '../selection';
import { useShortcut } from '../shortcuts/hooks';
import { personLabel, Query, useIssue, useProjectViewers, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';

const NO_IDS: readonly string[] = [];

/** The pickers a row opens (F8): status `S`, priority `P`, assignee `A`, labels `L`, estimate `⇧E` and due date `⇧D`. */
export type RowPicker = 'status' | 'priority' | 'assignee' | 'labels' | 'estimate' | 'due_date';

type Options = {
  /** The keyboard-selected row (its item key: the issue's ID, but under label grouping), which the keys act on. */
  selectedId: string | null;
  /** Puts focus on the selected row first, so the browser scrolls it into view before a picker opens beside it. */
  reveal: () => void;
  /** Phone web (narrow and touch): the assignee and labels cells are hidden and there are no row keys for them. */
  cellsHidden?: boolean;
  /** The list has no assignee cell (My issues, F10): the picker would anchor to nothing, so `A` declines. */
  assigneeHidden?: boolean;
  /** `false` stops every key: a board card is picked up (#191). */
  enabled?: boolean;
  /**
   * Bulk edit (#453): the marked rows, in reading order. While there are any the keys act on their issues, not on the selected row
   * (which still is where a picker opens), and a mouse click on a cell of a marked row does too.
   */
  markedIds?: readonly string[];
  /** The rows or cards there are, column by column: the open picker's row can leave them (#694). */
  columns: SelectionColumns;
};

/** The picker that is open: whose row it hangs from, and which issues a pick changes (`null`: that row's issue only). */
export type OpenRowPicker = { itemKey: string; picker: RowPicker; targets: readonly string[] | null };

/**
 * `S P A L I ⇧E ⇧D` on the selected row of a list (F8, #109), the same keys and rules as the issue view's properties. The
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
  columns,
}: Options) {
  const [open, setOpen] = useState<OpenRowPicker | null>(null);
  // The picker's row left the page: under label grouping a change of labels moves the issue to another row, which the
  // picker follows. With no row of the issue left it closes, so it doesn't open again when one comes back.
  if (open && !columns.some((items) => items.includes(open.itemKey))) {
    const next = sameThing(columns, open.itemKey, issueOfItemKey);
    setOpen(next && { ...open, itemKey: next.id });
  }
  const { canEdit, mutate } = useIssueMutation();
  const bulk = useBulkChange();
  const store = useStore();
  // An issue grouped by label has a row under each: the keys change it once.
  const markedIssueIds = useMemo(() => issuesOfItemKeys(markedIds), [markedIds]);
  const selectedIssueId = selectedId === null ? null : issueOfItemKey(selectedId);
  // A bulk change leaves out the issues of archived projects: they are read-only.
  const targets = useEditableIssueIds(markedIssueIds);
  const selectedArchived = useIssueArchived(selectedIssueId);
  // The latest marks for the mouse's `setPickerOpen`, which stays the same function for the life of the hook.
  const marks = useRef({ keys: markedIds, targets });
  marks.current = { keys: markedIds, targets };
  const skipped = markedIssueIds.length - targets.length;
  const skippedNow = useRef(skipped);
  skippedNow.current = skipped;
  const myId = useSyncIdentity()?.userId;
  const selected = useIssue(selectedIssueId);
  // Who can be assigned is the selected issue's project: a list of My issues or a team spans several.
  const viewers = useProjectViewers(selected?.project_id ?? '');
  // `⇧E` only where the issue's team estimates: there is no cell and no scale to pick from otherwise.
  const anchorIssue = useIssue(selectedIssueId ?? markedIssueIds[0] ?? null);
  const estimates = useEstimateScale(anchorIssue?.project_id) !== 'none';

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
      current?.itemKey === anchorId && current.picker === picker
        ? null
        : { itemKey: anchorId, picker, targets: bulkMode ? targets : null },
    );
  };
  const enabled = active && canEdit && anchorId !== null;
  useShortcut('issue.set-status', toggle('status'), { enabled });
  useShortcut('issue.set-priority', toggle('priority'), { enabled });
  useShortcut('issue.assign', toggle('assignee'), { enabled: enabled && !cellsHidden && !assigneeHidden });
  useShortcut('issue.add-labels', toggle('labels'), { enabled: enabled && !cellsHidden });
  useShortcut('issue.set-estimate', toggle('estimate'), { enabled: enabled && !cellsHidden && estimates });
  useShortcut('issue.set-due-date', toggle('due_date'), { enabled: enabled && !cellsHidden });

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
      if (!selectedIssueId) return false;
      const me = viewers.find((user) => user.id === myId);
      void mutate(
        'issue.set_assignee',
        { issue_id: selectedIssueId, assignee_id: myId },
        assigneeChangeText(me ? personLabel(me) : null),
      );
    },
    { enabled: canAssignMe },
  );

  /** A picker opened or closed by the mouse, or closed by `Esc` or a pick. */
  const setPickerOpen = useCallback((itemKey: string, picker: RowPicker, next: boolean) => {
    const { keys, targets: editable } = marks.current;
    const marked = keys.includes(itemKey) && editable.includes(issueOfItemKey(itemKey));
    if (next && skippedNow.current > 0 && marked) toast(skippedText(skippedNow.current));
    setOpen((current) => {
      // A cell of a marked row changes every marked issue, one of any other row only its own.
      if (next) return { itemKey, picker, targets: marked ? editable : null };
      return current?.itemKey === itemKey && current.picker === picker ? null : current;
    });
  }, []);

  return { open, setPickerOpen };
}
