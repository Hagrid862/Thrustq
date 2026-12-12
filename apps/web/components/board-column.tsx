'use client';

import { useDraggable, useDragOperation, useDroppable } from '@dnd-kit/react';
import { IconPlus } from '@tabler/icons-react';
import type { IssueStatus } from '@thrustq/shared';
import { useCallback, useId, useMemo, useState } from 'react';
import { type DragData, type DropData, isDragData, landingIndex } from '../lib/board/drag';
import { heightChanged, layoutColumn } from '../lib/board/windowing';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { drawnRuns, listHeight, offsetAt } from '../lib/list/windowing';
import { useIssue, useStore } from '../lib/store';
import { BoardCard } from './board-card';
import { IconButton } from './icon-button';
import { groupLabel } from './issue-group-header';
import { MeasuredItem } from './measured-item';
import { StatusIcon, statusNames } from './status-icon';

type Props = {
  status: IssueStatus;
  /** The column's issues in display order: priority, then newest. */
  issueIds: readonly string[];
  prefix: string;
  workspace: string;
  /** Opens the create issue form with this status. */
  onCreate: () => void;
  /** Whether cards can be dragged: the local copy is confirmed and sync hasn't stopped (#192). */
  canDrag: boolean;
};

/**
 * One card's slot: the list item the drag library moves, with the card inside. While its card is dragged the slot
 * keeps its place as a dashed ghost (`board/card` `ghost`); the lifted copy is the board's drag overlay. The slot is a
 * list item with `aria-roledescription="draggable issue"` (accessibility.md, Board); the library's other attributes
 * (`tabindex`, `role`) are set here first so it leaves the item a plain, unfocusable list item.
 */
function CardSlot({
  issueId,
  prefix,
  workspace,
  index,
  count,
  canDrag,
  onHeight,
}: {
  issueId: string;
  prefix: string;
  workspace: string;
  index: number;
  count: number;
  canDrag: boolean;
  onHeight: (issueId: string, height: number) => void;
}) {
  const issue = useIssue(issueId);
  const key = issue ? issueKey(prefix, issue) : '';
  const status = issue?.status;
  const data = useMemo<DragData | undefined>(
    () => (status ? { issueId, key, status } : undefined),
    [issueId, key, status],
  );
  const { ref, isDragSource } = useDraggable({ id: issueId, data, disabled: !canDrag });
  return (
    <MeasuredItem
      issueId={issueId}
      onHeight={onHeight}
      slotRef={ref}
      // Said out loud, so the drag library doesn't give the item `role="button"`.
      role="listitem"
      tabIndex={-1}
      aria-roledescription="draggable issue"
      // The gap between cards (`space/8`) is the slot's own padding, so a slot's height is its stride.
      className="pb-8"
      aria-posinset={index + 1}
      aria-setsize={count}
    >
      <BoardCard issueId={issueId} prefix={prefix} workspace={workspace} drag={isDragSource ? 'ghost' : undefined} />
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
export function BoardColumn({ status, issueIds, prefix, workspace, onCreate, canDrag }: Props) {
  const headingId = useId();
  const dropData = useMemo<DropData>(() => ({ status }), [status]);
  const { ref: dropRef, isDropTarget } = useDroppable({ id: status, data: dropData });
  const { source } = useDragOperation();
  const sourceData = isDragData(source?.data) ? source.data : null;
  // Dropping on the card's own status changes nothing, so that column shows no target.
  const targeted = isDropTarget && sourceData !== null && sourceData.status !== status;
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());
  const layout = useMemo(() => layoutColumn(issueIds, measured), [issueIds, measured]);
  const { ref, range } = useWindowedRange<HTMLUListElement>(layout);

  const onHeight = useCallback((issueId: string, height: number) => {
    setMeasured((current) => {
      if (!heightChanged(current.get(issueId), height)) return current;
      return new Map(current).set(issueId, height);
    });
  }, []);

  // The card being dragged stays drawn even if the column scrolls it out of view, or the drag would lose its source.
  // It is its own run when it is far from the window, with a spacer for what lies between.
  const runs = drawnRuns(range, issueIds.length, sourceData ? issueIds.indexOf(sourceData.issueId) : null);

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
      <header className="flex h-32 shrink-0 items-center gap-8 px-4">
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
                    prefix={prefix}
                    workspace={workspace}
                    index={run.start + offset}
                    count={issueIds.length}
                    canDrag={canDrag}
                    onHeight={onHeight}
                  />
                )),
            ])}
            <li
              key="gap:end"
              aria-hidden
              style={{ height: listHeight(layout) - offsetAt(layout, runs[runs.length - 1]?.end ?? 0) }}
            />
            {targeted && sourceData && (
              <InsertionLine ids={issueIds} top={(index) => layout.offsets[index] ?? 0} sourceId={sourceData.issueId} />
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
