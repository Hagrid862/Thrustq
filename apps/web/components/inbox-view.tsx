'use client';

import { useCallback, useMemo } from 'react';
import { useInboxIds, useUnreadInboxCount } from '../lib/inbox/use-inbox';
import { useInboxActions } from '../lib/inbox/use-inbox-actions';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { myIssuesViewState } from '../lib/list/view-state';
import { drawnRuns, type ListLayout, offsetAt } from '../lib/list/windowing';
import { useShortcut } from '../lib/shortcuts/hooks';
import { useRow, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { useSelection } from '../lib/use-selection';
import { EmptyState } from './empty-state';
import { MarkAllReadButton, useMarkAllReadCommand } from './inbox-mark-all';
import { InboxRow } from './inbox-row';
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/** A row is `h-row` (`size/row`, 36) and `max-md:h-44` on phones (layout.md): the CSS and these must agree. */
const ROW_HEIGHT = 36;
const PHONE_ROW_HEIGHT = 44;

/** The rows are one flat run of one height: the top of row `i` is `i` times it. */
function rowLayout(count: number, height: number): ListLayout {
  return { offsets: Array.from({ length: count + 1 }, (_, index) => index * height) };
}

function InboxList({ workspace, ids }: { workspace: string; ids: readonly string[] }) {
  const actions = useInboxActions();
  const phone = usePhone();
  const layout = useMemo(() => rowLayout(ids.length, phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT), [ids.length, phone]);
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);
  const columns = useMemo(() => [ids], [ids]);

  const { markRead, toggleRead } = actions;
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
  return <div ref={ref}>{children}</div>;
}

/**
 * The Inbox (P7 to P11, #436): the person's notifications, newest first, read and unread, from the local copy only, so
 * it works offline and a notification made on the server appears with the next pull. A notification is listed only
 * while the person's current in-app switch for its type is on and they can see its issue (`store/inbox.ts`).
 *
 * Keyboard: `J` / `K` (and the arrows) move the selection, `Enter` opens the issue and marks the notification read,
 * `U` toggles read and unread. "Mark all as read" is a text button of the header and a `⌘K` command, both only while
 * something is unread. Nothing in it: "You're all caught up."
 */
export function InboxView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const ids = useInboxIds(userId);
  const unread = useUnreadInboxCount(userId);
  const { canEdit, markAllRead } = useInboxActions();
  const markAll = { visible: canEdit && unread > 0, run: markAllRead };
  useMarkAllReadCommand(markAll);

  const { kind } = myIssuesViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    sync,
    issueCount: ids.length,
    filtersActive: false,
    matchingCount: ids.length,
  });

  return (
    <>
      <ShellHeader title="Inbox" actions={<MarkAllReadButton {...markAll} />} />
      <ShellContent>
        <ListStateBody
          state={kind}
          list={<InboxList workspace={workspace} ids={ids} />}
          empty={<EmptyState kind="inbox" />}
          onClearFilters={() => {}}
        />
      </ShellContent>
    </>
  );
}
