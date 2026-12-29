'use client';

import { DragDropProvider, DragOverlay, useDragDropManager } from '@dnd-kit/react';
import { Presence } from '@lurtia/lurt';
import { IconEye } from '@tabler/icons-react';
import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions, HIDDEN_COLUMNS_MAX } from '@thrustq/shared';
import { type ComponentProps, useCallback, useMemo, useRef, useState } from 'react';
import { canDragIn, columnKeyIn, dropChange, isDragData, moveRefusal, sendMove } from '../lib/board/drag';
import type { Lift } from '../lib/board/keyboard-drag';
import { cx } from '../lib/cx';
import {
  compareBy,
  type DisplayGroup,
  groupDefaults,
  issueOfItemKey,
  issuesOfItemKeys,
  itemKey,
} from '../lib/display/groups';
import { effectiveGrouping, scopeKindOf, visibleProperties } from '../lib/display/options';
import { useDisplayGroups, useGroupName } from '../lib/display/use-display-groups';
import type { IssueFilters } from '../lib/filters/model';
import { restoreLostFocus } from '../lib/focus';
import { useIssueArchived } from '../lib/issue/use-archived';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useRememberTrail } from '../lib/issue/use-remember-trail';
import { useReportFindCount } from '../lib/list/find-in-view';
import { type RowPicker, useRowShortcuts } from '../lib/list/use-row-shortcuts';
import { type IssueScope, useIssue, useStore } from '../lib/store';
import { Query } from '../lib/store/query';
import { toast } from '../lib/toast';
import { useEverPresent } from '../lib/use-ever-present';
import { useNoBoard } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { Appear } from './appear';
import { BoardCard } from './board-card';
import { BoardColumn } from './board-column';
import { dragPluginsFor, dragSensors } from './board-drag';
import { useKeyboardDrag } from './board-keyboard-drag';
import { BulkBar } from './bulk-bar';
import { BulkBarActions } from './bulk-bar-actions';
import { BulkIssueCommands } from './bulk-commands';
import { type CreateIssueOptions, useCreateIssue } from './create-issue-provider';
import { GroupIcon } from './group-icon';
import { IconButton } from './icon-button';
import { IssueCommands } from './issue-commands';
import { IssueContextMenu } from './issue-context-menu';

type Props = {
  /** Whose issues the board shows: a project's (#111) or a cycle's, which spans the projects of its team (#427). */
  scope: IssueScope;
  /** The workspace slug of the address, for the cards' links. */
  workspace: string;
  /** The filters (#198): the cards that match. Every column stays, empty or not. */
  filters?: IssueFilters;
  /** The display options (#694): what the columns are, the order in them, what a card shows and the hidden columns. */
  options?: DisplayOptions;
  /** Saves which columns are hidden. Without it no column can be hidden or shown. */
  onHiddenColumns?: (keys: string[]) => void;
  /** Where a column's "+" creates, besides the column's status: the project, and for a cycle's board the cycle. */
  create?: Omit<CreateIssueOptions, 'status'>;
};

function HiddenColumn({
  group,
  onShow,
  ...presence
}: {
  group: DisplayGroup;
  onShow?: (group: DisplayGroup) => void;
} & Pick<ComponentProps<'li'>, 'ref' | 'inert'>) {
  const name = useGroupName(group);
  return (
    <li {...presence} className="motion-fold">
      <div>
        <div className="flex h-8 items-center gap-2 px-2">
          <GroupIcon grouping={group.grouping} value={group.value} status={group.status} />
          <span className="min-w-0 truncate text-small text-text-secondary">{name}</span>
          <span className="text-small text-text-tertiary tabular-nums">{group.issueIds.length}</span>
          <span className="flex-1" />
          {onShow && (
            <IconButton
              icon={IconEye}
              size="small"
              label={`Show ${name} column`}
              data-show-column={group.key}
              onClick={() => onShow(group)}
            />
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * The cards' context menu (#694). On a touch screen a long press first picks the card up, so the menu waits to see
 * whether the finger lifts where it was or drags the card.
 */
function CardContextMenu(props: Omit<ComponentProps<typeof IssueContextMenu>, 'held'>) {
  const manager = useDragDropManager();
  return <IssueContextMenu {...props} held={() => manager?.dragOperation.status.idle === false} />;
}

const countMarked = (keys: ReadonlySet<string>) => issuesOfItemKeys([...keys]).length;
const keyOfGroup = (group: DisplayGroup) => group.key;

/** The selection is remembered per board, so `Esc` from the issue brings its board back with the same card (F9). */
function memoryKeyOf(scope: IssueScope): string {
  if ('projectId' in scope) return `board:${scope.projectId}`;
  if ('cycleId' in scope) return `board:cycle:${scope.cycleId}`;
  if ('tab' in scope) return `board:my:${scope.tab}`;
  return 'teamId' in scope ? `board:team:${scope.teamId}` : `board:assignee:${scope.assigneeId}`;
}

/**
 * A board of issues (F9, #111): all six statuses as columns in workflow order, Backlog to Canceled, Done and Canceled
 * open, scrolling sideways; inside a column the cards are by priority, then newest. Every column shows even when it is
 * empty ("No issues"), so a filtered board keeps its shape. The display options (#694) can make the columns priorities,
 * people, projects, labels or cycles, order them otherwise and hide some; a drag then changes what the columns stand for
 * (not for projects and labels, which don't drag). An empty project never gets here: the view shows the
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
export function IssueBoard({
  scope,
  workspace,
  filters,
  create,
  options = DEFAULT_DISPLAY_OPTIONS,
  onHiddenColumns,
}: Props) {
  const kind = scopeKindOf(scope);
  const grouping = effectiveGrouping(options.group_by, kind, 'board');
  const groups = useDisplayGroups(scope, options, 'board', filters);
  const hidden = options.hidden_columns;
  const shownGroups = useMemo(() => groups.filter((group) => !hidden.includes(group.key)), [groups, hidden]);
  // The cards on screen: a match in a hidden column is not one "Find in view" shows.
  useReportFindCount(useMemo(() => new Set(shownGroups.flatMap((group) => group.issueIds)).size, [shownGroups]));
  const hiddenGroups = useMemo(() => groups.filter((group) => hidden.includes(group.key)), [groups, hidden]);
  // A column that is hidden or shown closes or opens its width. Other columns altogether just change.
  const columnEntries = useEverPresent(shownGroups, keyOfGroup, grouping);
  const hiddenEntries = useEverPresent(hiddenGroups, keyOfGroup, `${grouping}:${hiddenGroups.length > 0}`);
  const { properties: chosen, order_by: orderBy, reverse } = options;
  const properties = useMemo(
    () => visibleProperties({ ...DEFAULT_DISPLAY_OPTIONS, properties: chosen }, { kind, layout: 'board', grouping }),
    [chosen, kind, grouping],
  );
  const compare = useMemo(() => compareBy({ order_by: orderBy, reverse }), [orderBy, reverse]);
  const createIssue = useCreateIssue();
  const store = useStore();
  const { canEdit, mutate } = useIssueMutation();
  const board = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const dragPlugins = useMemo(
    () => dragPluginsFor((issueId, column) => moveRefusal(new Query(store), issueId, column) !== null),
    [store],
  );
  const lifted = useIssue(lift?.issueId ?? null);
  const touchPhone = useNoBoard();

  // The selection moves over the cards of the columns, one array per column.
  const columns = useMemo(
    () => shownGroups.map((group) => group.issueIds.map((issueId) => itemKey(group, issueId))),
    [shownGroups],
  );
  // The issue view's previous and next walk the cards column by column (#699), each issue once.
  const trail = useMemo(() => issuesOfItemKeys(columns.flat()), [columns]);
  useRememberTrail(trail);
  const openCard = useCallback((key: string) => {
    board.current?.querySelector<HTMLAnchorElement>(`[data-item-key="${CSS.escape(key)}"] a`)?.click();
  }, []);
  const selection = useSelection({
    kind: 'board',
    columns,
    onOpen: openCard,
    memoryKey: memoryKeyOf(scope),
    // A card that is picked up takes the arrows, and nothing else acts on the selection meanwhile.
    enabled: lift === null,
    multi: !touchPhone,
    countMarked,
    thingOf: issueOfItemKey,
  });
  const markedIssueIds = useMemo(() => issuesOfItemKeys(selection.markedIds), [selection.markedIds]);
  const selectedIssueId = selection.selectedId === null ? null : issueOfItemKey(selection.selectedId);
  const pickers = useRowShortcuts({
    selectedId: selection.selectedId,
    reveal: selection.focusSelected,
    enabled: lift === null,
    markedIds: selection.markedIds,
    columns,
  });
  // A card of an archived project can't be picked up, like it can't be dragged.
  const selectedArchived = useIssueArchived(lift?.issueId ?? selectedIssueId);
  const movable = canDragIn(grouping);
  const { announcement } = useKeyboardDrag({
    lift,
    setLift,
    selectedId: selection.selectedId,
    columns: shownGroups,
    grouping: movable ? grouping : 'status',
    orderBy,
    canEdit: movable && canEdit && !selectedArchived,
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
  // The button that hid or showed a column leaves with it: focus goes to the one that undoes it, or to the board.
  const hideColumn = (group: DisplayGroup) => {
    // That button is past the last column: only somebody on the keyboard is taken there, a click leaves the board where it is.
    const preventScroll = !document.activeElement?.matches(':focus-visible');
    onHiddenColumns?.([...hidden.filter((key) => key !== group.key), group.key].slice(-HIDDEN_COLUMNS_MAX));
    restoreLostFocus(() =>
      document.querySelector<HTMLElement>(`[data-show-column="${group.key}"]`)?.focus({ preventScroll }),
    );
  };
  const showColumn = (group: DisplayGroup) => {
    onHiddenColumns?.(hidden.filter((key) => key !== group.key));
    restoreLostFocus(() =>
      board.current?.querySelector<HTMLElement>(`[data-column="${group.key}"] header button`)?.focus(),
    );
  };

  return (
    <DragDropProvider
      sensors={dragSensors}
      plugins={dragPlugins}
      // A pointer drag starts: a card picked up by the keyboard is put down.
      onDragStart={() => setLift(null)}
      onDragEnd={({ canceled, operation: { source, target } }) => {
        const change = dropChange({ canceled, source, target });
        if (!change) return;
        const refusal = moveRefusal(new Query(store), change.issueId, change.to);
        if (refusal !== null) toast(refusal);
        else sendMove(mutate, change.issueId, change.to);
      }}
    >
      {/* The selected card's actions in the command menu, as the list does with its selected row; none while one is picked up. */}
      <IssueCommands
        issueId={lift === null && markedIssueIds.length === 0 ? selectedIssueId : null}
        workspace={workspace}
      />
      <BulkIssueCommands issueIds={lift === null ? markedIssueIds : []} />
      {/* No menu while a card is picked up by the keyboard: the card is what the keys act on. */}
      <CardContextMenu workspace={workspace} selection={selection} disabled={lift !== null}>
        <div
          ref={board}
          // The build finds the board's code by this attribute, for the shell worker (lib/offline/board-chunks.ts).
          data-board-code=""
          // The columns end above the bulk bar while cards are selected (WCAG 2.4.11).
          className={cx(
            'flex min-h-0 w-max min-w-full flex-1 gap-2 pointer-coarse:select-none',
            'transition-[padding-bottom] duration-(--lurt-duration-base) ease-(--lurt-ease-standard) motion-reduce:transition-none',
            markedIssueIds.length > 0 && 'pb-18',
          )}
        >
          {columnEntries.map(({ key, item: group, present, added }) => (
            <Presence key={key} present={present} appear={added}>
              <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] motion-item [--collapse-bleed:0px] [--collapse-gap:--spacing(2)]">
                <BoardColumn
                  group={group}
                  workspace={workspace}
                  properties={properties}
                  compare={compare}
                  canDrag={movable && canEdit}
                  selectedId={selection.selectedId}
                  itemProps={selection.itemProps}
                  openPicker={pickers.open}
                  onPicker={onPicker}
                  lift={
                    lift && lifted && movable
                      ? { issueId: lift.issueId, target: lift.target, from: columnKeyIn(shownGroups, lifted, grouping) }
                      : null
                  }
                  onCreate={(column) => createIssue.open({ ...create, ...groupDefaults(column) })}
                  onHide={onHiddenColumns && hideColumn}
                />
              </div>
            </Presence>
          ))}
          <Appear>
            {hiddenGroups.length > 0 && (
              <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] motion-item [--collapse-gap:--spacing(2)]">
                <section aria-label="Hidden columns" className="flex w-60 flex-col gap-1 overflow-y-auto py-2">
                  <h2 className="m-0 flex h-8 shrink-0 items-center px-2 text-small text-text-tertiary">
                    Hidden columns
                  </h2>
                  <ul className="m-0 flex list-none flex-col p-0">
                    {hiddenEntries.map(({ key, item: group, present, added }) => (
                      <Presence key={key} present={present} appear={added}>
                        <HiddenColumn group={group} onShow={onHiddenColumns && showColumn} />
                      </Presence>
                    ))}
                  </ul>
                </section>
              </div>
            )}
          </Appear>
        </div>
      </CardContextMenu>
      <BulkBar
        count={markedIssueIds.length}
        onClear={selection.clearMarks}
        actions={<BulkBarActions issueIds={markedIssueIds} />}
      />
      {/* What the keyboard drag does, step by step (accessibility.md, Board). The pointer's has the library's own. */}
      <div role="status" aria-live="polite" data-keyboard-drag-status className="sr-only">
        {announcement}
      </div>
      {/* The lifted card follows the pointer. It is a picture of the card: the real one stays behind as the ghost. */}
      <DragOverlay dropAnimation={null}>
        {(source) =>
          isDragData(source.data) ? (
            <div aria-hidden inert>
              <BoardCard issueId={source.data.issueId} workspace={workspace} properties={properties} drag="dragging" />
            </div>
          ) : null
        }
      </DragOverlay>
    </DragDropProvider>
  );
}
