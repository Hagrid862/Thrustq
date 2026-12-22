'use client';

import { useDraggable, useDragOperation, useDroppable } from '@dnd-kit/react';
import { IconPlus } from '@tabler/icons-react';
import type { IssueStatus } from '@thrustq/shared';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { type DragData, type DropData, isDragData, landingIndex } from '../lib/board/drag';
import { heightChanged, layoutColumn } from '../lib/board/windowing';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import type { OpenRowPicker, RowPicker } from '../lib/list/use-row-shortcuts';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { drawnRuns, listHeight, offsetAt } from '../lib/list/windowing';
import { personLabel, useIsBlocked, useIssue, useRow, useStore, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import type { SelectionItemProps } from '../lib/use-selection';
import { BoardCard } from './board-card';
import { IconButton } from './icon-button';
import { groupLabel } from './issue-group-header';
import { MeasuredItem } from './measured-item';
import { priorityNames } from './priority-icon';
import { StatusIcon, statusNames } from './status-icon';

type Props = {
  status: IssueStatus;
  /** The column's issues in display order: priority, then newest. */
  issueIds: readonly string[];
  workspace: string;
  /** Opens the create issue form with this status. */
  onCreate: () => void;
  /** Whether cards can be dragged: the local copy is confirmed and sync hasn't stopped (#192). */
  canDrag: boolean;
  /** The keyboard selection (#191): this board's selected issue, if any, and the props that make a card its item. */
  selectedId: string | null;
  itemProps: (issueId: string) => SelectionItemProps;
  /** The picker open now, which belongs to one card, and how a card opens or closes one. */
  openPicker: OpenRowPicker | null;
  onPicker: (issueId: string, picker: RowPicker, open: boolean) => void;
  /** The card picked up with `Space`, the status it would land in and the one it has, or `null`. */
  lift: { issueId: string; target: IssueStatus; from: IssueStatus } | null;
};

/**
 * One card's slot: the list item that is the keyboard selection's item (#191) and the one the drag library moves, with
 * the card inside. While its card is dragged the slot keeps its place as a dashed ghost (`board/card` `ghost`); the
 * lifted copy is the board's drag overlay. The slot is a list item with `aria-roledescription="draggable issue"`
 * (accessibility.md, Board) and, as the selection's item, focusable with one roving `tabindex` and named like a list
 * row. The library's other attributes (`role`) are set here first so it leaves the item a plain list item.
 */
function CardSlot({
  issueId,
  workspace,
  index,
  count,
  canDrag,
  item,
  picker,
  targets,
  onPicker,
  lifted,
  onHeight,
}: {
  issueId: string;
  workspace: string;
  index: number;
  count: number;
  canDrag: boolean;
  item: SelectionItemProps;
  picker: RowPicker | null;
  targets: readonly string[] | null;
  onPicker: (issueId: string, picker: RowPicker, open: boolean) => void;
  lifted: boolean;
  onHeight: (issueId: string, height: number) => void;
}) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const blocked = useIsBlocked(issueId, useSyncIdentity()?.userId);
  const key = issue && project ? issueKey(project.prefix, issue) : '';
  const status = issue?.status;
  const data = useMemo<DragData | undefined>(
    () => (status ? { issueId, key, status } : undefined),
    [issueId, key, status],
  );
  const { ref: dragRef, isDragSource } = useDraggable({
    id: issueId,
    data,
    disabled: !canDrag || project?.archived_at != null,
  });

  // Two owners of the slot's element: the drag library and the selection. The selection's ref hands back its cleanup.
  const { ref: itemRef } = item;
  const itemCleanup = useRef<(() => void) | undefined>(undefined);
  const slotRef = useCallback(
    (element: HTMLLIElement | null) => {
      dragRef(element);
      if (element) itemCleanup.current = itemRef(element);
      else {
        itemCleanup.current?.();
        itemCleanup.current = undefined;
      }
    },
    [dragRef, itemRef],
  );

  const summary = issue
    ? [
        `${key}: ${issue.title}`,
        statusNames[issue.status],
        priorityNames[issue.priority],
        assignee ? `assigned to ${personLabel(assignee)}` : 'unassigned',
        ...(blocked ? ['blocked'] : []),
        // Bulk edit (#453): which cards are in the selection, said with the card (`aria-selected` is not a role of a list item).
        ...(item['data-marked'] === undefined ? [] : ['selected']),
      ].join(', ')
    : undefined;
  const selected = item['data-selected'] !== undefined;
  const marked = item['data-marked'] !== undefined;

  return (
    <MeasuredItem
      issueId={issueId}
      onHeight={onHeight}
      slotRef={slotRef}
      tabIndex={item.tabIndex}
      data-selection-item={item['data-selection-item']}
      data-selected={item['data-selected']}
      data-marked={item['data-marked']}
      onClickCapture={item.onClickCapture}
      onFocus={item.onFocus}
      onBlur={item.onBlur}
      // Said out loud, so the drag library doesn't give the item `role="button"`.
      role="listitem"
      aria-label={summary}
      aria-current={selected ? 'true' : undefined}
      aria-roledescription="draggable issue"
      // The gap between cards (`space/8`) is the slot's own padding, so a slot's height is its stride.
      className="pb-8 outline-none"
      aria-posinset={index + 1}
      aria-setsize={count}
    >
      <BoardCard
        issueId={issueId}
        workspace={workspace}
        selected={selected}
        marked={marked}
        targets={targets}
        picker={picker}
        onPicker={onPicker}
        drag={isDragSource ? 'ghost' : lifted ? 'lifted' : undefined}
      />
    </MeasuredItem>
  );
}

/**
 * The 2 px `accent/focus` insertion line of a drop target (components.md, `board/column` `drop-target`): where the
 * dragged card will land, which is by priority, then newest, not where the pointer is. A decorative shape.
 */
function InsertionLine({
  ids,
  top,
  sourceId,
}: {
  ids: readonly string[];
  top: (index: number) => number;
  sourceId: string;
}) {
  const store = useStore();
  const dragged = useIssue(sourceId);
  const index = useMemo(
    () => (dragged ? landingIndex(ids, dragged, (id) => store.row('issue', id)) : 0),
    [ids, dragged, store],
  );
  // The line sits in the middle of the 8 px gap above the card it lands before (at the very top for the first).
  const y = index === 0 ? 0 : top(index) - 5;
  return (
    <li
      aria-hidden
      data-insertion-line
      className="pointer-events-none absolute inset-x-0 h-2 rounded-full bg-accent-focus"
      style={{ top: y }}
    />
  );
}

/**
 * `board/column` (components.md, #111): a 300 px plain lane, a 32 px header (status icon, name, count, "+") and the
 * cards, scrolling on their own. A group labelled by its heading, a list of cards inside (accessibility.md). Only
 * the cards near the viewport are in the DOM: a column of hundreds stays cheap (the MVP budget is 1,000 issues in
 * one project, and one column may hold most of them).
 */
export function BoardColumn({
  status,
  issueIds,
  workspace,
  onCreate,
  canDrag,
  selectedId,
  itemProps,
  openPicker,
  onPicker,
  lift,
}: Props) {
  const headingId = useId();
  const dropData = useMemo<DropData>(() => ({ status }), [status]);
  const { ref: dropRef, isDropTarget } = useDroppable({ id: status, data: dropData });
  const { source } = useDragOperation();
  const sourceData = isDragData(source?.data) ? source.data : null;
  // The card on its way: the one the pointer drags, or the one picked up with `Space`, which is over the status chosen
  // with the arrows. Dropping on the card's own status changes nothing, so that column shows no target.
  const dragged = sourceData ?? (lift ? { issueId: lift.issueId, status: lift.from } : null);
  const over = sourceData ? isDropTarget : lift?.target === status;
  const targeted = over && dragged !== null && dragged.status !== status;
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());
  const layout = useMemo(() => layoutColumn(issueIds, measured), [issueIds, measured]);
  const { ref, range } = useWindowedRange<HTMLUListElement>(layout);

  const onHeight = useCallback((issueId: string, height: number) => {
    setMeasured((current) => {
      if (!heightChanged(current.get(issueId), height)) return current;
      return new Map(current).set(issueId, height);
    });
  }, []);

  // The card being dragged stays drawn even if the column scrolls it out of view, or the drag would lose its source;
  // so does the selected one, or it would lose its node and its focus (#191). It is its own run when it is far from the
  // window, with a spacer for what lies between.
  const pinned = sourceData?.issueId ?? selectedId;
  const runs = drawnRuns(range, issueIds.length, pinned === null ? null : issueIds.indexOf(pinned));

  return (
    // A group labelled by its heading (accessibility.md, "Board"): a `fieldset` would be a form control.
    // biome-ignore lint/a11y/useSemanticElements: see above
    <div
      ref={dropRef}
      role="group"
      aria-labelledby={headingId}
      className={cx(
        'flex h-full w-300 shrink-0 flex-col gap-8 rounded-8 p-8 transition-colors duration-(--motion-hover-out)',
        targeted && 'bg-surface-selected',
      )}
      data-status={status}
      data-drop-target={targeted || undefined}
    >
      <header className="flex h-32 shrink-0 items-center gap-8 pl-8">
        <StatusIcon status={status} aria-hidden />
        <h2 id={headingId} aria-label={groupLabel(status, issueIds.length)} className="m-0 flex items-center gap-8">
          <span className="text-body-medium text-text-primary">{statusNames[status]}</span>
          <span className="text-small text-text-tertiary tabular-nums">{issueIds.length}</span>
        </h2>
        <span className="flex-1" />
        <IconButton icon={IconPlus} size="small" label={`Create ${statusNames[status]} issue`} onClick={onCreate} />
      </header>
      {/* The 4 px around the cards keep their focus ring from being clipped by the scroll area. */}
      <div className="-m-4 min-h-0 flex-1 overflow-y-auto p-4">
        {issueIds.length === 0 ? (
          <p className="m-0 px-4 py-8 text-small text-text-tertiary">No issues</p>
        ) : (
          <ul ref={ref} aria-labelledby={headingId} className="relative m-0 list-none p-0">
            {runs.flatMap((run, runIndex) => [
              <li
                key={`gap:${run.start}`}
                aria-hidden
                style={{ height: offsetAt(layout, run.start) - offsetAt(layout, runs[runIndex - 1]?.end ?? 0) }}
              />,
              ...issueIds
                .slice(run.start, run.end)
                .map((issueId, offset) => (
                  <CardSlot
                    key={issueId}
                    issueId={issueId}
                    workspace={workspace}
                    index={run.start + offset}
                    count={issueIds.length}
                    canDrag={canDrag}
                    item={itemProps(issueId)}
                    picker={openPicker?.issueId === issueId ? openPicker.picker : null}
                    targets={openPicker?.issueId === issueId ? openPicker.targets : null}
                    onPicker={onPicker}
                    lifted={lift?.issueId === issueId}
                    onHeight={onHeight}
                  />
                )),
            ])}
            <li
              key="gap:end"
              aria-hidden
              style={{ height: listHeight(layout) - offsetAt(layout, runs[runs.length - 1]?.end ?? 0) }}
            />
            {targeted && dragged && (
              <InsertionLine ids={issueIds} top={(index) => layout.offsets[index] ?? 0} sourceId={dragged.issueId} />
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
