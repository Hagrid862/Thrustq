'use client';

import { useDraggable, useDragOperation, useDroppable } from '@dnd-kit/react';
import { IconEyeOff, IconPlus } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { canDragIn, type DragData, type DropData, isDragData, landingIndex, movePatch } from '../lib/board/drag';
import { heightChanged, layoutColumn } from '../lib/board/windowing';
import { cx } from '../lib/cx';
import { createInGroupLabel, type DisplayGroup, groupKey, itemKey } from '../lib/display/groups';
import type { VisibleProperties } from '../lib/display/options';
import { useCanCreateIn, useGroupName } from '../lib/display/use-display-groups';
import { issueKey } from '../lib/issue/issue-key';
import type { OpenRowPicker, RowPicker } from '../lib/list/use-row-shortcuts';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { drawnRuns, listHeight, offsetAt } from '../lib/list/windowing';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIsBlocked, useIssue, useRow, useStore, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import type { SelectionItemProps } from '../lib/use-selection';
import { BoardCard } from './board-card';
import { GroupIcon } from './group-icon';
import { IconButton } from './icon-button';
import { groupLabel } from './issue-group-header';
import { MeasuredItem } from './measured-item';
import { priorityNames } from './priority-icon';

type Props = {
  /** What the column stands for and its issues in display order. */
  group: DisplayGroup;
  workspace: string;
  /** What a card shows (#694). Keep it stable. */
  properties: VisibleProperties;
  /** The board's order of two issues: where a dragged card would land. Keep it stable. */
  compare: (a: SyncRow<'issue'>, b: SyncRow<'issue'>) => number;
  /** Opens the create issue form in this column. */
  onCreate: (group: DisplayGroup) => void;
  /** Takes the column off the board (#694). Without it the header has no button for it. */
  onHide?: (group: DisplayGroup) => void;
  /** Whether cards can be dragged: the local copy is confirmed and sync hasn't stopped (#192). */
  canDrag: boolean;
  /** The keyboard selection (#191): this board's selected card (its item key), if any, and the props that make a card its item. */
  selectedId: string | null;
  itemProps: (itemKey: string) => SelectionItemProps;
  /** The picker open now, which belongs to one card, and how a card opens or closes one. */
  openPicker: OpenRowPicker | null;
  onPicker: (itemKey: string, picker: RowPicker, open: boolean) => void;
  /** The card picked up with `Space`, the column it would land in and the one it is in, or `null`. */
  lift: { issueId: string; target: string; from: string } | null;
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
  cardKey,
  group,
  groupName,
  properties,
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
  /** The card's item key: the issue's ID, but under label grouping. */
  cardKey: string;
  group: DisplayGroup;
  groupName: string;
  properties: VisibleProperties;
  workspace: string;
  index: number;
  count: number;
  canDrag: boolean;
  item: SelectionItemProps;
  picker: RowPicker | null;
  targets: readonly string[] | null;
  onPicker: (itemKey: string, picker: RowPicker, open: boolean) => void;
  lifted: boolean;
  onHeight: (issueId: string, height: number) => void;
}) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const blocked = useIsBlocked(issueId, useSyncIdentity()?.userId);
  const key = issue && project ? issueKey(project.prefix, issue) : '';
  const { grouping, value, status: groupStatus } = group;
  const data = useMemo<DragData | undefined>(
    () => (key ? { issueId, key, grouping, value, status: groupStatus, name: groupName } : undefined),
    [issueId, key, grouping, value, groupStatus, groupName],
  );
  const { ref: dragRef, isDragSource } = useDraggable({
    id: cardKey,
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

  const status = useIssueStatus(issue);
  const summary = issue
    ? [
        `${key}: ${issue.title}`,
        status.name,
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
      issueId={cardKey}
      data-item-key={cardKey}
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
      aria-roledescription={canDragIn(group.grouping) ? 'draggable issue' : 'issue'}
      // The gap between cards (`space/8`) is the slot's own padding, so a slot's height is its stride.
      className="pb-8 outline-none"
      aria-posinset={index + 1}
      aria-setsize={count}
    >
      <BoardCard
        issueId={issueId}
        itemKey={cardKey}
        properties={properties}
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
 * dragged card will land, which is by the board's ordering, not where the pointer is. A decorative shape.
 */
function InsertionLine({
  ids,
  top,
  sourceId,
  group,
  compare,
}: {
  ids: readonly string[];
  top: (index: number) => number;
  sourceId: string;
  group: DisplayGroup;
  compare: (a: SyncRow<'issue'>, b: SyncRow<'issue'>) => number;
}) {
  const store = useStore();
  const dragged = useIssue(sourceId);
  const index = useMemo(() => {
    if (!dragged) return 0;
    // The card as the drop leaves it: with this column's value, and updated now.
    const moved = { ...dragged, ...movePatch(group), updated_at: new Date().toISOString() };
    return landingIndex(ids, moved, (id) => store.row('issue', id), compare);
  }, [ids, dragged, group, store, compare]);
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
 * `board/column` (components.md, #111): a plain lane of 264 to 300 px (`board-column-width`), a 32 px header (the group's icon, name, count, "+" and
 * "hide") and the cards, scrolling on their own. A group labelled by its heading, a list of cards inside
 * (accessibility.md). Only the cards near the viewport are in the DOM: a column of hundreds stays cheap (the MVP budget
 * is 1,000 issues in one project, and one column may hold most of them).
 */
export function BoardColumn({
  group,
  workspace,
  properties,
  compare,
  onCreate,
  onHide,
  canDrag,
  selectedId,
  itemProps,
  openPicker,
  onPicker,
  lift,
}: Props) {
  const headingId = useId();
  const { grouping, value, issueIds } = group;
  const name = useGroupName(group);
  const canCreate = useCanCreateIn(group);
  const keys = useMemo(
    () => issueIds.map((issueId) => itemKey({ key: group.key, grouping }, issueId)),
    [issueIds, group.key, grouping],
  );
  const { status } = group;
  const dropData = useMemo<DropData>(() => ({ grouping, value, status, name }), [grouping, value, status, name]);
  const { ref: dropRef, isDropTarget } = useDroppable({ id: group.key, data: dropData, disabled: !canDrag });
  const { source } = useDragOperation();
  const sourceData = isDragData(source?.data) ? source.data : null;
  // The card on its way: the one the pointer drags, or the one picked up with `Space`, which is over the column chosen
  // with the arrows. Dropping on the card's own column changes nothing, so that one shows no target.
  const dragged = sourceData
    ? { issueId: sourceData.issueId, from: groupKey(sourceData.grouping, sourceData.value) }
    : lift;
  const over = sourceData ? isDropTarget : lift?.target === group.key;
  const targeted = over && dragged !== null && dragged.from !== group.key;
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());
  const layout = useMemo(() => layoutColumn(keys, measured), [keys, measured]);
  const { ref, range } = useWindowedRange<HTMLUListElement>(layout);

  const onHeight = useCallback((cardKey: string, height: number) => {
    setMeasured((current) => {
      if (!heightChanged(current.get(cardKey), height)) return current;
      return new Map(current).set(cardKey, height);
    });
  }, []);

  // The card being dragged stays drawn even if the column scrolls it out of view, or the drag would lose its source;
  // so does the selected one, or it would lose its node and its focus (#191). It is its own run when it is far from the
  // window, with a spacer for what lies between.
  const pinned = sourceData ? itemKey({ key: group.key, grouping }, sourceData.issueId) : selectedId;
  const runs = drawnRuns(range, issueIds.length, pinned === null ? null : keys.indexOf(pinned));

  return (
    // A group labelled by its heading (accessibility.md, "Board"): a `fieldset` would be a form control.
    // biome-ignore lint/a11y/useSemanticElements: see above
    <div
      ref={dropRef}
      role="group"
      aria-labelledby={headingId}
      className={cx(
        'group/column board-column-width flex h-full shrink-0 flex-col gap-8 rounded-12 p-8 transition-colors duration-(--motion-hover-out)',
        targeted && 'bg-surface-selected',
      )}
      data-status={grouping === 'status' ? (group.status?.category ?? value) : undefined}
      data-column={group.key}
      data-drop-target={targeted || undefined}
    >
      <header className="flex h-32 shrink-0 items-center gap-8 pr-8 pl-12">
        <GroupIcon grouping={grouping} value={value} status={status} />
        <h2
          id={headingId}
          aria-label={groupLabel(name, issueIds.length)}
          className="m-0 flex min-w-0 items-center gap-8"
        >
          <span className="truncate text-body-medium text-text-primary">{name}</span>
          <span className="text-small text-text-tertiary tabular-nums">{issueIds.length}</span>
        </h2>
        <span className="flex-1" />
        {onHide && (
          <IconButton
            icon={IconEyeOff}
            size="small"
            label={`Hide ${name} column`}
            onClick={() => onHide(group)}
            // With a mouse it shows when the column is pointed at or has focus; a finger always sees it.
            className="pointer-fine:opacity-0 pointer-fine:group-focus-within/column:opacity-100 pointer-fine:group-hover/column:opacity-100"
          />
        )}
        {canCreate && (
          <IconButton
            icon={IconPlus}
            size="small"
            label={createInGroupLabel(grouping, name)}
            onClick={() => onCreate(group)}
          />
        )}
      </header>
      <div className="board-column-scroll min-h-0 flex-1 overflow-y-auto">
        {/* As wide as a card, whatever the scrollbar takes: a classic bar eats the gutter, never the cards. */}
        <div className="board-column-cards">
          {issueIds.length === 0 ? (
            <p className="m-0 px-12 py-16 text-center text-small text-text-tertiary">No issues</p>
          ) : (
            <ul ref={ref} aria-labelledby={headingId} className="relative m-0 list-none p-0">
              {runs.flatMap((run, runIndex) => [
                <li
                  key={`gap:${run.start}`}
                  aria-hidden
                  style={{ height: offsetAt(layout, run.start) - offsetAt(layout, runs[runIndex - 1]?.end ?? 0) }}
                />,
                ...issueIds.slice(run.start, run.end).map((issueId, offset) => {
                  const cardKey = keys[run.start + offset] ?? issueId;
                  return (
                    <CardSlot
                      key={issueId}
                      issueId={issueId}
                      cardKey={cardKey}
                      group={group}
                      groupName={name}
                      properties={properties}
                      workspace={workspace}
                      index={run.start + offset}
                      count={issueIds.length}
                      canDrag={canDrag}
                      item={itemProps(cardKey)}
                      picker={openPicker?.itemKey === cardKey ? openPicker.picker : null}
                      targets={openPicker?.itemKey === cardKey ? openPicker.targets : null}
                      onPicker={onPicker}
                      lifted={lift?.issueId === issueId}
                      onHeight={onHeight}
                    />
                  );
                }),
              ])}
              <li
                key="gap:end"
                aria-hidden
                style={{ height: listHeight(layout) - offsetAt(layout, runs[runs.length - 1]?.end ?? 0) }}
              />
              {targeted && dragged && (
                <InsertionLine
                  ids={issueIds}
                  top={(index) => layout.offsets[index] ?? 0}
                  sourceId={dragged.issueId}
                  group={group}
                  compare={compare}
                />
              )}
            </ul>
          )}
          {issueIds.length > 0 && !targeted && (
            // A card cut by the bottom edge fades out. The room before it keeps the last card clear of the fade.
            <>
              <div aria-hidden className="h-8" />
              <div
                aria-hidden
                className="pointer-events-none sticky -bottom-8 z-20 -mt-16 h-16 bg-linear-to-t from-surface-panel to-transparent forced-colors:hidden"
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
