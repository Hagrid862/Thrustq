'use client';

import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions, issueStatusSchema } from '@thrustq/shared';
import { type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  createInGroupLabel,
  type DisplayGroup,
  groupDefaults,
  groupKey,
  issueOfItemKey,
  issuesOfItemKeys,
} from '../lib/display/groups';
import { effectiveGrouping, scopeKindOf, visibleProperties } from '../lib/display/options';
import { useCanCreateIn, useDisplayGroups, useGroupName } from '../lib/display/use-display-groups';
import type { IssueFilters } from '../lib/filters/model';
import { useRememberTrail } from '../lib/issue/use-remember-trail';
import { useFindText, useReportFindCount } from '../lib/list/find-in-view';
import { rememberCollapsed, rememberedCollapsed } from '../lib/list/group-memory';
import { useGroupCollapse } from '../lib/list/use-group-collapse';
import { useRowShortcuts } from '../lib/list/use-row-shortcuts';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { buildItems, drawnRuns, indexOfRow, layoutItems, listHeight, offsetAt } from '../lib/list/windowing';
import { useShortcut } from '../lib/shortcuts/hooks';
import { type IssueScope, useNewAssignmentIssueIds, useRow } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNoBoard } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { BULK_BAR_ROOM, BulkBar } from './bulk-bar';
import { BulkBarActions } from './bulk-bar-actions';
import { BulkIssueCommands } from './bulk-commands';
import { type CreateIssueOptions, useCreateIssue } from './create-issue-provider';
import { GroupIcon } from './group-icon';
import { IssueCommands } from './issue-commands';
import { IssueContextMenu } from './issue-context-menu';
import { IssueGroupHeader } from './issue-group-header';
import { IssuePeek } from './issue-peek';
import { IssueRow } from './issue-row';

type Props = {
  /** Whose issues the list shows: a project's, a team's (all its projects) or an assignee's (My issues, F10). */
  scope: IssueScope;
  /** The workspace slug of the address, for the rows' links. */
  workspace: string;
  /** The filters (#198): only the matching issues show, and groups with no match are hidden. Without any every status shows, empty or not. */
  filters?: IssueFilters;
  /** The display options (#694): grouping, ordering, what a row shows. By status, priority then newest without them. */
  options?: DisplayOptions;
  /**
   * What a group header's "+" opens the create form with, besides the group's status. The default is the scope's project,
   * or a team's Triage; a cycle's page passes its team's Triage and the cycle (#427). Under another grouping the "+"
   * starts the issue in that group: its priority, assignee, project, label or cycle.
   */
  create?: Omit<CreateIssueOptions, 'status'>;
};

/** The header is `h-32`, a row `h-row` (`size/row`, 36) and `max-md:h-56` on phones, two lines: the CSS and these must agree. */
const HEADER_HEIGHT = 32;
const ROW_HEIGHT = 36;
const PHONE_ROW_HEIGHT = 56;

/** The selection is remembered per list, so `Esc` from an issue brings its list back with the same row (F9). */
function selectionKey(scope: IssueScope): string {
  if ('projectId' in scope) return `project:${scope.projectId}`;
  if ('cycleId' in scope) return `cycle:${scope.cycleId}`;
  if ('tab' in scope) return `my:${scope.tab}`;
  return 'teamId' in scope ? `team:${scope.teamId}` : `assignee:${scope.assigneeId}`;
}

const PHONE_QUERY = '(max-width: 767px)';
const NONE_COLLAPSED: ReadonlySet<string> = new Set();
const countMarked = (keys: ReadonlySet<string>) => issuesOfItemKeys([...keys]).length;

function subscribePhone(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function isPhone() {
  return typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

function DisplayGroupHeader({
  group,
  count,
  expanded,
  locked,
  onToggle,
  onCreate,
  inset,
}: {
  group: DisplayGroup;
  count: number;
  expanded: boolean;
  locked: boolean;
  onToggle: (group: DisplayGroup) => void;
  onCreate: (group: DisplayGroup) => void;
  inset: boolean;
}) {
  const name = useGroupName(group);
  const canCreate = useCanCreateIn(group);
  return (
    <IssueGroupHeader
      name={name}
      icon={<GroupIcon grouping={group.grouping} value={group.value} status={group.status} />}
      count={count}
      expanded={expanded}
      onToggle={() => onToggle(group)}
      locked={locked}
      onCreate={canCreate ? () => onCreate(group) : undefined}
      createLabel={createInGroupLabel(group.grouping, name)}
      inset={inset}
    />
  );
}

/**
 * An issue list (F9, #190; My issues and a team's, F10, #110): one group per status, active work first, Done and Canceled collapsed until the
 * person opens them. The display options (#694) can group, order and fill the rows otherwise (`lib/display`). Which groups are open is kept per list in memory for the session (`group-memory`), so `Esc` or the
 * browser's back from an issue brings the list back as it was. A list with nothing remembered starts from the account's
 * setting (`useGroupCollapse`, #449): every group the person closed or opened in any list, on any device.
 *
 * My issues (`scope.assigneeId`) shows each row's project instead of its assignee. A team's list spans its projects:
 * each row reads its own project for its ID, and the keys act on the selected issue's project.
 *
 * Only the rows near the viewport are in the DOM (the MVP budget is 1,000 issues in one project): the list is a flat
 * sequence of headers and rows of two fixed heights, and `useWindowedRange` picks the slice that shows. Each row reads
 * its own issue, so this component re-renders when a group's membership changes, not when an issue's fields do.
 *
 * The keyboard (#109): `J` / `K` (and the arrows) move the selection over the rows of the open groups, `Enter` opens the
 * selected one, `Space` peeks at it (#699), `S P A L` open its pickers and `I` assigns it to you (F8). Bulk edit (#453, P16): `X`, `Shift+J` / `Shift+K`,
 * `Shift+click` and `⌘A` mark several rows, a bar says how many ("3 selected"), `S P A L I` and the command menu then
 * change all of them, and `Esc` clears the marks. Phone web keeps one selection. The selected row is drawn even when it lies
 * outside the slice (`drawnRuns`), so it keeps its node and focus while the person scrolls away, and a key that moves to
 * a row that isn't drawn yet scrolls to it. The selection is remembered per list, so `Esc` from the issue brings the
 * list back with it (F9), and it follows its issue when a pull reorders or regroups the rows.
 */
export function IssueList({ scope, workspace, filters, options = DEFAULT_DISPLAY_OPTIONS, create }: Props) {
  const mine = 'assigneeId' in scope;
  const kind = scopeKindOf(scope);
  const grouping = effectiveGrouping(options.group_by, kind, 'list');
  const groups = useDisplayGroups(scope, options, 'list', filters);
  // While "Find in view" narrows the list (#706), what it found shows: no group is closed over a match.
  const find = useFindText();
  useReportFindCount(useMemo(() => new Set(groups.flatMap((group) => group.issueIds)).size, [groups]));
  const shown = options.properties;
  const properties = useMemo(
    () => visibleProperties({ ...DEFAULT_DISPLAY_OPTIONS, properties: shown }, { kind, layout: 'list', grouping }),
    [shown, kind, grouping],
  );
  // The dots of new assignments (F16): My issues only, asked once for the whole list.
  const myId = useSyncIdentity()?.userId ?? '';
  const newIssueIds = useNewAssignmentIssueIds(mine ? myId : '');
  const isNew = useMemo(() => new Set(newIssueIds), [newIssueIds]);
  const createIssue = useCreateIssue();
  const team = useRow('team', 'teamId' in scope ? scope.teamId : null);
  // Where a "+" on a group header creates: the project, or a team's Triage. My issues has none: the form picks (F7).
  const createIn = create ?? { projectId: 'projectId' in scope ? scope.projectId : team?.default_project_id };
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  // Phone web is a narrow **touch** screen: a narrow window with a mouse (a laptop at 200 % zoom) keeps bulk edit and
  // every row key (layout.md, "Breakpoints (web)"). Its rows are still the narrow ones, so `phone` is for the layout.
  const touchPhone = useNoBoard();
  // Which groups are open comes back with the list after `Esc` from an issue (kept per list, in memory): a selected row in a group the
  // person opened is still there to be selected. A list with nothing remembered (`null`) follows the account's setting,
  // read on every render: on a new browser it arrives with the first pull, after the list is on screen.
  // Statuses are what the account remembers as closed; under another grouping the list's own memory is all there is.
  const byStatus = grouping === 'status';
  const memoryKey = byStatus ? selectionKey(scope) : `${selectionKey(scope)}:${grouping}`;
  const account = useGroupCollapse();
  const [groupState, setGroupState] = useState(() => ({
    key: memoryKey,
    collapsed: rememberedCollapsed(memoryKey) ?? null,
  }));
  // The same component can be given another list (another scope or grouping): it starts from what that one remembers.
  if (groupState.key !== memoryKey)
    setGroupState({ key: memoryKey, collapsed: rememberedCollapsed(memoryKey) ?? null });
  // By status, the closed groups are kept as statuses; otherwise as group keys.
  // A team's further status in a category (#714) goes by its id and follows the category until the list is touched.
  const accountCollapsed = useMemo(
    () =>
      new Set<string>([
        ...account.collapsed,
        ...groups.flatMap((group) =>
          group.status && group.value && account.collapsed.has(group.status.category) ? [group.value] : [],
        ),
      ]),
    [account.collapsed, groups],
  );
  const collapsed: ReadonlySet<string> = groupState.collapsed ?? (byStatus ? accountCollapsed : NONE_COLLAPSED);
  // A list with nothing remembered whose every issue is in a closed group (a view of Done issues, say) would read as
  // empty: it opens those groups, and keeps them open while it is on screen.
  const filled = groups.filter((group) => group.issueIds.length > 0);
  if (
    byStatus &&
    groupState.collapsed === null &&
    filled.length > 0 &&
    filled.every((group) => collapsed.has(group.value as string))
  ) {
    const open = new Set(collapsed);
    for (const group of filled) open.delete(group.value as string);
    setGroupState({ key: memoryKey, collapsed: open });
  }
  const collapsedKeys = useMemo(
    () => (byStatus ? new Set([...collapsed].map((status) => groupKey('status', status))) : collapsed),
    [byStatus, collapsed],
  );

  const items = useMemo(() => buildItems(groups, find ? NONE_COLLAPSED : collapsedKeys), [groups, find, collapsedKeys]);
  const layout = useMemo(
    () => layoutItems(items, { header: HEADER_HEIGHT, row: phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT }),
    [items, phone],
  );
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);

  // The selection moves over the rows of the open groups, in the order they are drawn. A header isn't part of it.
  const columns = useMemo(() => [items.flatMap((item) => (item.kind === 'row' ? [item.itemKey] : []))], [items]);
  const openRow = useCallback(
    (key: string) => {
      const row = ref.current?.querySelector(`[data-item-key="${CSS.escape(key)}"]`);
      row?.querySelector<HTMLAnchorElement>('a')?.click();
    },
    [ref],
  );
  // Phone web keeps one selection (P16): none of the keys of bulk edit are bound there.
  const selection = useSelection({
    kind: 'list',
    columns,
    onOpen: openRow,
    memoryKey: selectionKey(scope),
    multi: !touchPhone,
    countMarked,
    thingOf: issueOfItemKey,
  });
  const onCheck = touchPhone ? undefined : selection.check;
  const markedIssueIds = useMemo(() => issuesOfItemKeys(selection.markedIds), [selection.markedIds]);
  const selectedIssueId = selection.selectedId === null ? null : issueOfItemKey(selection.selectedId);
  const pickers = useRowShortcuts({
    selectedId: selection.selectedId,
    reveal: selection.focusSelected,
    cellsHidden: touchPhone,
    // My issues shows no assignee unless asked to, and `A` has never been a key of it (F10).
    assigneeHidden: kind === 'mine' && !properties.assignee,
    markedIds: selection.markedIds,
    columns,
  });
  const pinned = indexOfRow(items, selection.selectedId);
  // The issue view's previous and next walk this order (#699). Grouped by label an issue has a row per label: once is enough.
  const trail = useMemo(() => issuesOfItemKeys(columns[0] ?? []), [columns]);
  useRememberTrail(trail);
  // Peek (#699): a panel with the selected issue. It follows the selection and goes with it.
  const [peeking, setPeeking] = useState(false);
  // With no row left to follow (every group closed) it is closed for good, not waiting to come back.
  if (peeking && selection.selectedId === null) setPeeking(false);
  const { focusSelected } = selection;
  const closePeek = useCallback(() => {
    // Focus inside the panel would be lost with it: it goes back to the row.
    if (document.activeElement?.closest('[data-peek]')) focusSelected();
    setPeeking(false);
  }, [focusSelected]);
  useShortcut(
    'list.peek',
    () => {
      if (!selection.selectedId) return false;
      setPeeking((open) => !open);
    },
    { enabled: !touchPhone },
  );

  const toggle = useCallback(
    (group: DisplayGroup) => {
      if (find) return;
      const value = byStatus ? (group.value as string) : group.key;
      const next = new Set(collapsed);
      if (!next.delete(value)) next.add(value);
      rememberCollapsed(memoryKey, next);
      setGroupState({ key: memoryKey, collapsed: next });
      // The account remembers categories.
      const category = issueStatusSchema.safeParse(group.value);
      if (byStatus && category.success) account.save(category.data, next.has(value));
    },
    [find, byStatus, collapsed, memoryKey, account.save],
  );

  const onPicker = pickers.setPickerOpen;

  const runs = drawnRuns(range, items.length, pinned);
  // The picker open now belongs to one row: the others get `null`, so they stay as they were.
  const openPicker = pickers.open;

  // One flat list of keyed children: a row keeps its DOM node, and the focus in it, when the slice moves and the row
  // goes from the slice to being the lone selected one (or back). Wrapping each run in a keyed element would remount it.
  const children: ReactNode[] = [];
  let drawnUpTo = 0;
  for (const [index, run] of runs.entries()) {
    children.push(
      <div
        key={`gap:${index}`}
        aria-hidden
        style={{ height: offsetAt(layout, run.start) - offsetAt(layout, drawnUpTo) }}
      />,
    );
    for (const item of items.slice(run.start, run.end)) {
      children.push(
        item.kind === 'header' ? (
          <DisplayGroupHeader
            key={item.key}
            group={item.group}
            count={item.count}
            expanded={item.expanded}
            locked={find !== ''}
            onToggle={toggle}
            onCreate={(group) => createIssue.open({ ...createIn, ...groupDefaults(group) })}
            inset={!touchPhone}
          />
        ) : (
          <IssueRow
            key={item.key}
            issueId={item.issueId}
            itemKey={item.itemKey}
            workspace={workspace}
            properties={properties}
            isNew={isNew.has(item.issueId)}
            item={selection.itemProps(item.itemKey)}
            picker={openPicker?.itemKey === item.itemKey ? openPicker.picker : null}
            targets={openPicker?.itemKey === item.itemKey ? openPicker.targets : null}
            onPicker={onPicker}
            onCheck={onCheck}
          />
        ),
      );
    }
    drawnUpTo = run.end;
  }
  children.push(<div key="gap:end" aria-hidden style={{ height: listHeight(layout) - offsetAt(layout, drawnUpTo) }} />);

  // Only display options can leave nothing to draw (completed issues hidden). A filtered page that matches nothing says
  // so itself and never draws the list, so here the filters matched completed issues only.
  if (items.length === 0) {
    return (
      <p ref={ref} className="m-0 px-16 py-12 text-small text-text-tertiary">
        {find ? `No issues in this view match “${find}”.` : 'Nothing to show with these display options.'}
      </p>
    );
  }

  return (
    <>
      <IssueContextMenu workspace={workspace} selection={selection}>
        {/* A long press on a row opens its menu (#694), so on a touch screen it doesn't select text. */}
        <div
          ref={ref}
          // While rows are marked, every row shows its checkbox.
          data-marking={selection.markedIds.length > 0 || undefined}
          className="group/marks pointer-coarse:select-none"
        >
          {/* The keyboard-selected row is the issue the command menu acts on (F12, #194); the marked rows, all of them (#453). */}
          <IssueCommands issueId={markedIssueIds.length > 0 ? null : selectedIssueId} workspace={workspace} />
          <BulkIssueCommands issueIds={markedIssueIds} />
          {children}
          {selection.markedIds.length > 0 && <div aria-hidden style={{ height: BULK_BAR_ROOM }} />}
          <BulkBar
            count={markedIssueIds.length}
            onClear={selection.clearMarks}
            actions={<BulkBarActions issueIds={markedIssueIds} />}
          />
        </div>
      </IssueContextMenu>
      {/* After the list, so `Tab` from a row stays in it; outside the menu's element, so a right-click here is the browser's. */}
      {peeking && selectedIssueId && <IssuePeek issueId={selectedIssueId} workspace={workspace} onClose={closePeek} />}
    </>
  );
}
