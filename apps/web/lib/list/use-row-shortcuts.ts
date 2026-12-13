'use client';

import { useCallback, useState } from 'react';
import { assigneeChangeText } from '../issue/change-announcement';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useShortcut } from '../shortcuts/hooks';
import { personLabel, useIssue, useProjectViewers } from '../store';
import { useSyncIdentity } from '../sync/provider';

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
};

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
}: Options) {
  const [open, setOpen] = useState<{ issueId: string; picker: RowPicker } | null>(null);
  const { canEdit, mutate } = useIssueMutation();
  const myId = useSyncIdentity()?.userId;
  const selected = useIssue(selectedId);
  // Who can be assigned is the selected issue's project: a list of My issues or a team spans several.
  const viewers = useProjectViewers(selected?.project_id ?? '');

  const toggle = (picker: RowPicker) => () => {
    if (!selectedId) return false;
    reveal();
    setOpen((current) =>
      current?.issueId === selectedId && current.picker === picker ? null : { issueId: selectedId, picker },
    );
  };
  const enabled = active && canEdit && selectedId !== null;
  useShortcut('issue.set-status', toggle('status'), { enabled });
  useShortcut('issue.set-priority', toggle('priority'), { enabled });
  useShortcut('issue.assign', toggle('assignee'), { enabled: enabled && !cellsHidden && !assigneeHidden });
  useShortcut('issue.add-labels', toggle('labels'), { enabled: enabled && !cellsHidden });

  const canAssignMe =
    enabled && !!myId && !!selected && selected.assignee_id !== myId && viewers.some((user) => user.id === myId);
  useShortcut(
    'issue.assign-to-me',
    () => {
      if (!canAssignMe || !myId || !selectedId) return false;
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
    setOpen((current) => {
      if (next) return { issueId, picker };
      return current?.issueId === issueId && current.picker === picker ? null : current;
    });
  }, []);

  return { open, setPickerOpen };
}
