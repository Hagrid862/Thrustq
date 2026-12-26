'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { isInboxFiltering, NO_INBOX_FILTERS } from '../lib/inbox/filters';
import type { InboxSection } from '../lib/inbox/sections';
import {
  useInboxClock,
  useInboxFilterOptions,
  useInboxIds,
  useInboxSections,
  useUnreadInboxCount,
} from '../lib/inbox/use-inbox';
import { useInboxActions } from '../lib/inbox/use-inbox-actions';
import { useInboxFilters } from '../lib/inbox/use-inbox-filters';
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
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/** A row is `h-row` (`size/row`, 36) and `max-md:h-56` on phones, a date heading `h-32`: the CSS and these must agree. */
const ROW_HEIGHT = 36;
const PHONE_ROW_HEIGHT = 56;
const HEADING_HEIGHT = 32;

type Item = { heading: InboxSection } | { id: string };

/** The rows as one flat sequence, each date group's heading before its first row. */
function withHeadings(ids: readonly string[], sections: readonly InboxSection[]): Item[] {
  const items: Item[] = [];
  for (const [index, id] of ids.entries()) {
    const section = sections[index];
    if (section && section !== sections[index - 1]) items.push({ heading: section });
    items.push({ id });
  }
  return items;
}

function itemLayout(items: readonly Item[], rowHeight: number): ListLayout {
  const offsets = [0];
  for (const item of items) offsets.push((offsets.at(-1) ?? 0) + ('id' in item ? rowHeight : HEADING_HEIGHT));
  return { offsets };
}

type ListProps = {
  workspace: string;
  ids: readonly string[];
  /** The date group of each, in the same order. */
  sections: readonly InboxSection[];
  /** Asks until when to snooze the notification. Stable. */
  onSnooze: (notificationId: string) => void;
  onSelectedChange: (notificationId: string | null) => void;
};

function InboxList({ workspace, ids, sections, onSnooze, onSelectedChange }: ListProps) {
  const actions = useInboxActions();
  const now = useInboxClock(useSyncIdentity()?.userId);
  const phone = usePhone();
  const items = useMemo(() => withHeadings(ids, sections), [ids, sections]);
  const layout = useMemo(() => itemLayout(items, phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT), [items, phone]);
  // How many each date group holds, said beside its name as on an issue list's group header.
  const counts = useMemo(() => {
    const byName = new Map<InboxSection, number>();
    for (const section of sections) byName.set(section, (byName.get(section) ?? 0) + 1);
    return byName;
  }, [sections]);
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);
  const columns = useMemo(() => [ids], [ids]);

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
  const selectedId = selection.selectedId;
  const selected = useRow('notification', selectedId);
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
  useEffect(() => onSelectedChange(selectedId), [selectedId, onSelectedChange]);
  const rowActions = useMemo(
    () =>
      canEdit
        ? {
            toggleRead: (id: string) => void toggleRead(id),
            snooze: onSnooze,
            remove: (id: string) => void remove(id),
          }
        : undefined,
    [canEdit, toggleRead, onSnooze, remove],
  );
  const select = selection.select;
  const elementOf = selection.elementOf;

  const pinned = selection.selectedId === null ? -1 : items.findIndex((item) => 'id' in item && item.id === selectedId);
  const runs = drawnRuns(range, items.length, pinned === -1 ? null : pinned);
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
    for (const item of items.slice(run.start, run.end)) {
      children.push(
        'id' in item ? (
          <InboxRow
            key={item.id}
            notificationId={item.id}
            workspace={workspace}
            now={now}
            item={selection.itemProps(item.id)}
            onOpen={markRead}
            actions={rowActions}
          />
        ) : (
          <div
            key={`heading:${item.heading}`}
            className="flex h-32 items-center gap-8 rounded-8 bg-surface-group-header px-16 md:pl-32"
          >
            <h2 className="m-0 text-body-medium text-text-primary">{item.heading}</h2>
            <span className="text-small text-text-tertiary tabular-nums">{counts.get(item.heading)}</span>
          </div>
        ),
      );
    }
    drawnUpTo = run.end;
  }
  children.push(
    <div key="gap:end" aria-hidden style={{ height: offsetAt(layout, items.length) - offsetAt(layout, drawnUpTo) }} />,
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
      <div ref={ref}>{children}</div>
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
  const sections = useInboxSections(userId, filtering ? filters : undefined);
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
      <ShellContent>
        <ListStateBody
          state={kind}
          list={
            <InboxList
              workspace={workspace}
              ids={ids}
              sections={sections}
              onSnooze={setSnoozing}
              onSelectedChange={setSelectedId}
            />
          }
          empty={<EmptyState kind="inbox" />}
          onClearFilters={() => setFilters(NO_INBOX_FILTERS)}
          noResults="No notifications match these filters."
          filterBar={<InboxFilterBar filters={filters} options={filterOptions} onChange={setFilters} />}
        />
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
