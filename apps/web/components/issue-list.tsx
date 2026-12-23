'use client';

import type { IssueStatus } from '@thrustq/shared';
import { type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { type IssueFilters, isFiltering } from '../lib/filters/model';
import { useRememberTrail } from '../lib/issue/use-remember-trail';
import { rememberCollapsed, rememberedCollapsed } from '../lib/list/group-memory';
import { useGroupCollapse } from '../lib/list/use-group-collapse';
import { useRowShortcuts } from '../lib/list/use-row-shortcuts';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { buildItems, drawnRuns, indexOfRow, layoutItems, listHeight, offsetAt } from '../lib/list/windowing';
import { useShortcut } from '../lib/shortcuts/hooks';
import { type IssueScope, useIssueGroups, useNewAssignmentIssueIds, useRow } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNoBoard } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { BULK_BAR_ROOM, BulkBar } from './bulk-bar';
import { BulkIssueCommands } from './bulk-commands';
import { type CreateIssueOptions, useCreateIssue } from './create-issue-provider';
import { IssueCommands } from './issue-commands';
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
  /**
   * What a group header's "+" opens the create form with, besides the group's status. The default is the scope's project,
   * or a team's Triage; a cycle's page passes its team's Triage and the cycle (#427).
   */
  create?: Omit<CreateIssueOptions, 'status'>;
};

/** The header is `h-32`, a row `h-row` (`size/row`, 36) and `max-md:h-44` on phones (layout.md): the CSS and these must agree. */
const HEADER_HEIGHT = 32;
const ROW_HEIGHT = 36;
const PHONE_ROW_HEIGHT = 44;

/** The selection is remembered per list, so `Esc` from an issue brings its list back with the same row (F9). */
function selectionKey(scope: IssueScope): string {
  if ('projectId' in scope) return `project:${scope.projectId}`;
  if ('cycleId' in scope) return `cycle:${scope.cycleId}`;
  return 'teamId' in scope ? `team:${scope.teamId}` : `assignee:${scope.assigneeId}`;
}

const PHONE_QUERY = '(max-width: 767px)';

function subscribePhone(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function isPhone() {
  return typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * An issue list (F9, #190; My issues and a team's, F10, #110): one group per status, active work first, Done and Canceled collapsed until the
 * person opens them. Which groups are open is kept per list in memory for the session (`group-memory`), so `Esc` or the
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
export function IssueList({ scope, workspace, filters, create }: Props) {
  const mine = 'assigneeId' in scope;
  const filtered = filters !== undefined && isFiltering(filters);
  const groups = useIssueGroups(scope, undefined, filters);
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
  const memoryKey = selectionKey(scope);
  const account = useGroupCollapse();
  const [groupState, setGroupState] = useState(() => ({
    key: memoryKey,
    collapsed: rememberedCollapsed(memoryKey) ?? null,
  }));
  // The same component can be given another list (another scope): it starts again from what that list remembers.
  if (groupState.key !== memoryKey)
    setGroupState({ key: memoryKey, collapsed: rememberedCollapsed(memoryKey) ?? null });
  const collapsed = groupState.collapsed ?? account.collapsed;

  const items = useMemo(() => buildItems(groups, collapsed, { hideEmpty: filtered }), [groups, collapsed, filtered]);
  const layout = useMemo(
    () => layoutItems(items, { header: HEADER_HEIGHT, row: phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT }),
    [items, phone],
  );
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);

  // The selection moves over the rows of the open groups, in the order they are drawn. A header isn't part of it.
  const columns = useMemo(() => [items.flatMap((item) => (item.kind === 'row' ? [item.issueId] : []))], [items]);
  const openRow = useCallback(
    (issueId: string) => {
      const row = ref.current?.querySelector(`[data-issue-id="${CSS.escape(issueId)}"]`);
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
  });
  const pickers = useRowShortcuts({
    selectedId: selection.selectedId,
    reveal: selection.focusSelected,
    cellsHidden: touchPhone,
    assigneeHidden: mine,
    markedIds: selection.markedIds,
  });
  const pinned = indexOfRow(items, selection.selectedId);
  // The issue view's previous and next walk this order (#699).
  useRememberTrail(columns[0] ?? []);
  // Peek (#699): a panel with the selected issue. It follows the selection and goes with it.
  const [peeking, setPeeking] = useState(false);
  const closePeek = useCallback(() => setPeeking(false), []);
  useShortcut(
    'list.peek',
    () => {
      if (!selection.selectedId) return false;
      setPeeking((open) => !open);
    },
    { enabled: !touchPhone },
  );

  const toggle = useCallback(
    (status: IssueStatus) => {
      const next = new Set(collapsed);
      if (!next.delete(status)) next.add(status);
      rememberCollapsed(memoryKey, next);
      setGroupState({ key: memoryKey, collapsed: next });
      account.save(status, next.has(status));
    },
    [collapsed, memoryKey, account.save],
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
          <IssueGroupHeader
            key={item.key}
            status={item.status}
            count={item.count}
            expanded={item.expanded}
            onToggle={() => toggle(item.status)}
            onCreate={() => createIssue.open({ ...createIn, status: item.status })}
          />
        ) : (
          <IssueRow
            key={item.key}
            issueId={item.issueId}
            workspace={workspace}
            showProject={mine}
            isNew={isNew.has(item.issueId)}
            item={selection.itemProps(item.issueId)}
            picker={openPicker?.issueId === item.issueId ? openPicker.picker : null}
            targets={openPicker?.issueId === item.issueId ? openPicker.targets : null}
            onPicker={onPicker}
          />
        ),
      );
    }
    drawnUpTo = run.end;
  }
  children.push(<div key="gap:end" aria-hidden style={{ height: listHeight(layout) - offsetAt(layout, drawnUpTo) }} />);

  return (
    <div ref={ref}>
      {/* The keyboard-selected row is the issue the command menu acts on (F12, #194); the marked rows, all of them (#453). */}
      <IssueCommands issueId={selection.markedIds.length > 0 ? null : selection.selectedId} workspace={workspace} />
      <BulkIssueCommands issueIds={selection.markedIds} />
      {peeking && selection.selectedId && (
        <IssuePeek issueId={selection.selectedId} workspace={workspace} onClose={closePeek} />
      )}
      {children}
      {selection.markedIds.length > 0 && <div aria-hidden style={{ height: BULK_BAR_ROOM }} />}
      <BulkBar count={selection.markedIds.length} onClear={selection.clearMarks} />
    </div>
  );
}
