'use client';

import { DragDropProvider, DragOverlay } from '@dnd-kit/react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { dropChange, isDragData } from '../lib/board/drag';
import type { Lift } from '../lib/board/keyboard-drag';
import { cx } from '../lib/cx';
import type { IssueFilters } from '../lib/filters/model';
import { useIssueArchived } from '../lib/issue/use-archived';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useRememberTrail } from '../lib/issue/use-remember-trail';
import { type RowPicker, useRowShortcuts } from '../lib/list/use-row-shortcuts';
import { type IssueScope, useIssue, useIssueGroups, WORKFLOW_STATUS_ORDER } from '../lib/store';
import { useNoBoard } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { BoardCard } from './board-card';
import { BoardColumn } from './board-column';
import { dragPlugins, dragSensors } from './board-drag';
import { useKeyboardDrag } from './board-keyboard-drag';
import { BulkBar } from './bulk-bar';
import { BulkIssueCommands } from './bulk-commands';
import { type CreateIssueOptions, useCreateIssue } from './create-issue-provider';
import { IssueCommands } from './issue-commands';

type Props = {
  /** Whose issues the board shows: a project's (#111) or a cycle's, which spans the projects of its team (#427). */
  scope: IssueScope;
  /** The workspace slug of the address, for the cards' links. */
  workspace: string;
  /** The filters (#198): the cards that match. Every column stays, empty or not. */
  filters?: IssueFilters;
  /** Where a column's "+" creates, besides the column's status: the project, and for a cycle's board the cycle. */
  create?: Omit<CreateIssueOptions, 'status'>;
};

/** The selection is remembered per board, so `Esc` from the issue brings its board back with the same card (F9). */
function memoryKeyOf(scope: IssueScope): string {
  if ('projectId' in scope) return `board:${scope.projectId}`;
  if ('cycleId' in scope) return `board:cycle:${scope.cycleId}`;
  return 'teamId' in scope ? `board:team:${scope.teamId}` : `board:assignee:${scope.assigneeId}`;
}

/**
 * A board of issues (F9, #111): all six statuses as columns in workflow order, Backlog to Canceled, Done and Canceled
 * open, scrolling sideways; inside a column the cards are by priority, then newest. Every column shows even when it is
 * empty ("No issues"), so a filtered board keeps its shape. An empty project never gets here: the view shows the
 * list's empty state for both layouts.
 *
 * Dragging a card (#192) changes only its status, like the status picker: `issue.set_status`, optimistic and offline
 * capable, and a column is a status, not an order. A dropped card lands where the column's sort puts it (priority,
 * then newest), so nothing about its position is stored. A refusal rolls the move back, which puts the card in its old
 * column again, and the engine's rollback toast names the issue.
 *
 * The keyboard (#191): `↑ ↓ ← →` (and `J` / `K`) move the selection over the cards of the columns, `Enter` opens the
 * selected card, `S P A L` open its pickers and `I` assigns it to you, as in the list (F8). The selected card is drawn
 * even when its column has scrolled it out of range, so it keeps its node and focus, and it follows its issue through a
 * pull that reorders or moves cards, also into another column (a status change keeps the card selected). Bulk edit
 * (#453, P16) works as in the list: `X`, `Shift+J` / `Shift+K`, `Shift+click` and `⌘A` mark cards, the bar says how many,
 * `S P A L I` and the command menu change all of them, `Esc` clears. `Space` picks
 * the card up for a keyboard drag: `← →` choose the status, `Space` drops it, `Esc` cancels (`useKeyboardDrag`). The
 * selection is remembered per project, so `Esc` from the issue brings the board back with the same card (F9).
 *
 * The board is the rest of a flex column (the content card), under the filter bar, so its columns keep the height
 * that is left.
 */
export function IssueBoard({ scope, workspace, filters, create }: Props) {
  const groups = useIssueGroups(scope, WORKFLOW_STATUS_ORDER, filters);
  const createIssue = useCreateIssue();
  const { canEdit, mutate } = useIssueMutation();
  const board = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const lifted = useIssue(lift?.issueId ?? null);
  const touchPhone = useNoBoard();

  // The selection moves over the cards of the columns, one array per status in workflow order.
  const columns = useMemo(() => groups.map((group) => group.issueIds), [groups]);
  // The issue view's previous and next walk the cards column by column (#699).
  const trail = useMemo(() => columns.flat(), [columns]);
  useRememberTrail(trail);
  const openCard = useCallback((issueId: string) => {
    board.current?.querySelector<HTMLAnchorElement>(`[data-issue-id="${CSS.escape(issueId)}"] a`)?.click();
  }, []);
  const selection = useSelection({
    kind: 'board',
    columns,
    onOpen: openCard,
    memoryKey: memoryKeyOf(scope),
    // A card that is picked up takes the arrows, and nothing else acts on the selection meanwhile.
    enabled: lift === null,
    multi: !touchPhone,
  });
  const pickers = useRowShortcuts({
    selectedId: selection.selectedId,
    reveal: selection.focusSelected,
    enabled: lift === null,
    markedIds: selection.markedIds,
  });
  // A card of an archived project can't be picked up, like it can't be dragged.
  const selectedArchived = useIssueArchived(lift?.issueId ?? selection.selectedId);
  const { announcement } = useKeyboardDrag({
    lift,
    setLift,
    selectedId: selection.selectedId,
    canEdit: canEdit && !selectedArchived,
    mutate,
    filters,
  });
  const { keepFocus } = selection;
  const { setPickerOpen } = pickers;
  const onPicker = useCallback(
    (issueId: string, picker: RowPicker, open: boolean) => {
      // A pick that moves the card to another column closes the picker with its node: focus goes back to the new one.
      if (!open) keepFocus();
      setPickerOpen(issueId, picker, open);
    },
    [keepFocus, setPickerOpen],
  );

  return (
    <DragDropProvider
      sensors={dragSensors}
      plugins={dragPlugins}
      // A pointer drag starts: a card picked up by the keyboard is put down.
      onDragStart={() => setLift(null)}
      onDragEnd={({ canceled, operation: { source, target } }) => {
        const change = dropChange({ canceled, source, target });
        if (change) void mutate('issue.set_status', { issue_id: change.issueId, status: change.status });
      }}
    >
      {/* The selected card's actions in the command menu, as the list does with its selected row; none while one is picked up. */}
      <IssueCommands
        issueId={lift === null && selection.markedIds.length === 0 ? selection.selectedId : null}
        workspace={workspace}
      />
      <BulkIssueCommands issueIds={lift === null ? selection.markedIds : []} />
      <div
        ref={board}
        // The build finds the board's code by this attribute, for the shell worker (lib/offline/board-chunks.ts).
        data-board-code=""
        // The columns end above the bulk bar while cards are selected (WCAG 2.4.11).
        className={cx('flex min-h-0 w-max min-w-full flex-1 gap-4 p-4', selection.markedIds.length > 0 && 'pb-72')}
      >
        {groups.map((group) => (
          <BoardColumn
            key={group.status}
            status={group.status}
            issueIds={group.issueIds}
            workspace={workspace}
            canDrag={canEdit}
            selectedId={selection.selectedId}
            itemProps={selection.itemProps}
            openPicker={pickers.open}
            onPicker={onPicker}
            lift={lift && lifted ? { issueId: lift.issueId, target: lift.target, from: lifted.status } : null}
            onCreate={() => createIssue.open({ ...create, status: group.status })}
          />
        ))}
      </div>
      <BulkBar count={selection.markedIds.length} onClear={selection.clearMarks} />
      {/* What the keyboard drag does, step by step (accessibility.md, Board). The pointer's has the library's own. */}
      <div role="status" aria-live="polite" data-keyboard-drag-status className="sr-only">
        {announcement}
      </div>
      {/* The lifted card follows the pointer. It is a picture of the card: the real one stays behind as the ghost. */}
      <DragOverlay dropAnimation={null}>
        {(source) =>
          isDragData(source.data) ? (
            <div aria-hidden inert>
              <BoardCard issueId={source.data.issueId} workspace={workspace} drag="dragging" />
            </div>
          ) : null
        }
      </DragOverlay>
    </DragDropProvider>
  );
}
