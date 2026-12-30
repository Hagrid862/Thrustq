'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { isInboxFiltering, NO_INBOX_FILTERS } from '../lib/inbox/filters';
import { useInboxClock, useInboxFilterOptions, useInboxIds, useUnreadInboxCount } from '../lib/inbox/use-inbox';
import { useInboxActions } from '../lib/inbox/use-inbox-actions';
import { useInboxFilters } from '../lib/inbox/use-inbox-filters';
import { useListMotion } from '../lib/list/use-list-motion';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { myIssuesViewState } from '../lib/list/view-state';
import { drawnRuns, type ListLayout, offsetAt } from '../lib/list/windowing';
import { useShortcut } from '../lib/shortcuts/hooks';
import { useRow, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { EmptyState } from './empty-state';
import { InboxActionsMenu } from './inbox-commands';
import { InboxContextMenu } from './inbox-context-menu';
import { InboxFilterBar, InboxFilterMenu } from './inbox-filters';
import { MarkAllReadButton, useMarkAllReadCommand } from './inbox-mark-all';
import { InboxRow } from './inbox-row';
import { LazyTimeChoiceDialog } from './lazy-time-choice-dialog';
import { stateArrival } from './list-heading';
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/** A row is `h-row` (`size/row`, 40) and `max-md:h-11` on phones (layout.md): the CSS and these must agree. */
const ROW_HEIGHT = 40;
const PHONE_ROW_HEIGHT = 44;

/** The rows are one flat run of one height: the top of row `i` is `i` times it. */
function rowLayout(count: number, height: number): ListLayout {
  return { offsets: Array.from({ length: count + 1 }, (_, index) => index * height) };
}

type ListProps = {
  workspace: string;
  ids: readonly string[];
  /** Asks until when to snooze the notification. Stable. */
  onSnooze: (notificationId: string) => void;
  onSelectedChange: (notificationId: string | null) => void;
};

function InboxList({ workspace, ids, onSnooze, onSelectedChange }: ListProps) {
  const actions = useInboxActions();
  const now = useInboxClock(useSyncIdentity()?.userId);
  const phone = usePhone();
  const layout = useMemo(() => rowLayout(ids.length, phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT), [ids.length, phone]);
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);
  const columns = useMemo(() => [ids], [ids]);
  // A notification that comes, goes or moves does so in sight.
  useListMotion(ref, ids);

  const { canEdit, markRead, toggleRead, remove } = actions;
  // `Enter` follows the row's own link, so a click and the key take the same road and mark it read the same way.
  const openRow = useCallback(
    (notificationId: string) => {
      const row = ref.current?.querySelector(`[data-notification-id="${CSS.escape(notificationId)}"]`);
      row?.querySelector<HTMLAnchorElement>('a')?.click();
    },
    [ref],
  );
  const selection = useSelection({ kind: 'list', columns, onOpen: openRow, memoryKey: `inbox:${workspace}` });
  const selected = useRow('notification', selection.selectedId);
  useShortcut(
    'inbox.toggle-read',
    () => {
      if (!selection.selectedId) return false;
      void toggleRead(selection.selectedId);
      return true;
    },
    { enabled: selected !== undefined },
  );
  useShortcut(
    'inbox.snooze',
    () => {
      if (!selection.selectedId) return false;
      onSnooze(selection.selectedId);
      return true;
    },
    { enabled: selected !== undefined && canEdit },
  );
  useShortcut(
    'inbox.delete',
    () => {
      if (!selection.selectedId) return false;
      void remove(selection.selectedId);
      return true;
    },
    { enabled: selected !== undefined && canEdit },
  );
  const selectedId = selection.selectedId;
  useEffect(() => onSelectedChange(selectedId), [selectedId, onSelectedChange]);
  const select = selection.select;
  const elementOf = selection.elementOf;

  const pinned = selection.selectedId === null ? null : ids.indexOf(selection.selectedId);
  const runs = drawnRuns(range, ids.length, pinned === -1 ? null : pinned);
  const children = [];
  let drawnUpTo = 0;
  for (const [index, run] of runs.entries()) {
    children.push(
      <div
        key={`gap:${index}`}
        aria-hidden
        style={{ height: offsetAt(layout, run.start) - offsetAt(layout, drawnUpTo) }}
      />,
    );
    for (const notificationId of ids.slice(run.start, run.end)) {
      children.push(
        <InboxRow
          key={notificationId}
          notificationId={notificationId}
          workspace={workspace}
          now={now}
          item={selection.itemProps(notificationId)}
          onOpen={markRead}
        />,
      );
    }
    drawnUpTo = run.end;
  }
  children.push(
    <div key="gap:end" aria-hidden style={{ height: offsetAt(layout, ids.length) - offsetAt(layout, drawnUpTo) }} />,
  );
  return (
    <InboxContextMenu
      select={select}
      elementOf={elementOf}
      toggleRead={(id) => void toggleRead(id)}
      snooze={onSnooze}
      remove={(id) => void remove(id)}
      disabled={!canEdit}
    >
      <div ref={ref} className="relative">
        {children}
      </div>
    </InboxContextMenu>
  );
}

/**
 * The Inbox (P7 to P11, #436): the person's notifications, newest first, read and unread, from the local copy only, so
 * it works offline and a notification made on the server appears with the next pull. A notification is listed only
 * while the person's current in-app switch for its type is on and they can see its issue (`store/inbox.ts`).
 *
 * Keyboard: `J` / `K` (and the arrows) move the selection, `Enter` opens the issue and marks the notification read,
 * `U` toggles read and unread, `H` snoozes and `Backspace` deletes (#704); a row's context menu has the same. "Mark all as read" is a text button of the header and a `⌘K` command, both only while
 * something is unread. Nothing in it: "You're all caught up."
 *
 * "Filter" narrows the list by type, person, team and project, to unread only, or adds the snoozed ones (#704). The
 * choice is kept per browser.
 */
export function InboxView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const allIds = useInboxIds(userId);
  const [filters, setFilters] = useInboxFilters(workspace);
  const filterOptions = useInboxFilterOptions(userId);
  const filtering = isInboxFiltering(filters);
  const ids = useInboxIds(userId, filtering ? filters : undefined);
  const unread = useUnreadInboxCount(userId);
  const { canEdit, markAllRead, snooze, remove, removeAll } = useInboxActions();
  const markAll = { visible: canEdit && unread > 0, run: markAllRead };
  useMarkAllReadCommand(markAll);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The notification whose snooze is being picked.
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const stopSnoozing = useCallback(() => setSnoozing(null), []);
  const removeOne = useCallback((id: string) => void remove(id), [remove]);
  // "Delete all" is about the whole Inbox, not what the filters leave of it.
  const removeMany = useCallback((readOnly: boolean) => void removeAll(readOnly, allIds), [removeAll, allIds]);
  const snoozedRow = useRow('notification', snoozing);
  const snoozedUntil =
    snoozedRow?.snoozed_until && snoozedRow.snoozed_until > new Date().toISOString() ? snoozedRow.snoozed_until : null;

  const { kind } = myIssuesViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    sync,
    // Snoozed ones are in no unfiltered list: asking for them is what shows an Inbox that has nothing else.
    issueCount: Math.max(allIds.length, ids.length),
    filtersActive: filtering,
    matchingCount: ids.length,
  });

  return (
    <>
      <ShellHeader
        title="Inbox"
        actions={
          <>
            <MarkAllReadButton {...markAll} />
            <InboxFilterMenu filters={filters} options={filterOptions} onChange={setFilters} />
            <InboxActionsMenu
              visible={canEdit && (allIds.length > 0 || ids.length > 0)}
              anyRead={allIds.length > unread}
              anyAwake={allIds.length > 0}
              selectedId={ids.length > 0 ? selectedId : null}
              snooze={setSnoozing}
              remove={removeOne}
              removeAll={removeMany}
              markAllRead={markAll.visible ? () => void markAllRead() : undefined}
            />
          </>
        }
      />
      <ShellContent width="page" className="flex flex-col">
        {/* Outside the states, so it folds away with its last chip whatever takes the list's place. */}
        <InboxFilterBar filters={filters} options={filterOptions} onChange={setFilters} />
        {kind === 'no-results' ? (
          <EmptyState
            kind="no-results"
            sentence="No notifications match these filters."
            onClearFilters={() => setFilters(NO_INBOX_FILTERS)}
            className={stateArrival}
          />
        ) : (
          <ListStateBody
            state={kind}
            list={<InboxList workspace={workspace} ids={ids} onSnooze={setSnoozing} onSelectedChange={setSelectedId} />}
            empty={<EmptyState kind="inbox" className={stateArrival} />}
            onClearFilters={() => setFilters(NO_INBOX_FILTERS)}
          />
        )}
      </ShellContent>
      <LazyTimeChoiceDialog
        title="Snooze until"
        open={snoozing !== null}
        onClose={stopSnoozing}
        onPick={(until) => {
          if (snoozing) void snooze(snoozing, until);
        }}
        current={
          snoozing && snoozedUntil
            ? { at: snoozedUntil, removeLabel: 'Unsnooze', remove: () => void snooze(snoozing, null) }
            : undefined
        }
      />
    </>
  );
}
