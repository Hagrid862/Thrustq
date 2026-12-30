'use client';

import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useStore } from '../store';
import { timeLabel } from './times';

/** What the Inbox page changes: read state of the person's own notifications, offline too (the push follows). */
export type InboxActions = {
  /** Whether the copy can be changed now: confirmed and sync not stopped. Without it nothing is sent. */
  canEdit: boolean;
  /** Marks a notification read, if it is unread. Says nothing: opening an issue is its own announcement. */
  markRead: (notificationId: string) => Promise<void>;
  /** `U`: unread becomes read and read becomes unread, and says which. */
  toggleRead: (notificationId: string) => Promise<void>;
  /** "Mark all as read": every unread notification the Inbox shows (a type whose in-app switch is off stays unread, #491). */
  markAllRead: () => Promise<void>;
  /** Hides a notification until `until`; it comes back unread (#704). `null` shows a snoozed one again now. */
  snooze: (notificationId: string, until: Date | null) => Promise<void>;
  remove: (notificationId: string) => Promise<void>;
  /** `E`: into the archive, read, or out of it again. */
  toggleArchived: (notificationId: string) => Promise<void>;
  /** Archives what the Inbox shows, all of it or only the read ones; `listed` is what the person sees. */
  archiveAll: (readOnly: boolean, listed: readonly string[]) => Promise<void>;
  /** Deletes what the Inbox shows, all of it or only the read ones; `listed` is what the person sees. */
  removeAll: (readOnly: boolean, listed: readonly string[]) => Promise<void>;
};

/**
 * The changes of the Inbox as the sync engine's mutations (`notification.mark_read`, `.mark_unread`,
 * `.mark_all_read`, `.snooze`, `.set_archived`, `.archive_all`, `.delete`, `.delete_all`). The optimistic change is in the store before a call returns, so the dot, the count and the
 * sidebar badge change at once; a refusal is rolled back with a toast by the engine. The row's state is read when the
 * action runs, so `U` twice leaves it as it was.
 */
export function useInboxActions(): InboxActions {
  const store = useStore();
  const { canEdit, mutate } = useIssueMutation();

  const markRead = useCallback(
    async (notificationId: string) => {
      if (!canEdit || store.row('notification', notificationId)?.read_at !== null) return;
      await mutate('notification.mark_read', { notification_id: notificationId });
    },
    [canEdit, store, mutate],
  );

  const toggleRead = useCallback(
    async (notificationId: string) => {
      const row = store.row('notification', notificationId);
      if (!canEdit || !row) return;
      if (row.read_at === null) {
        await mutate('notification.mark_read', { notification_id: notificationId }, 'Marked as read');
      } else {
        await mutate('notification.mark_unread', { notification_id: notificationId }, 'Marked as unread');
      }
    },
    [canEdit, store, mutate],
  );

  const markAllRead = useCallback(async () => {
    if (!canEdit) return;
    await mutate('notification.mark_all_read', {}, 'Marked all as read');
  }, [canEdit, mutate]);

  const snooze = useCallback(
    async (notificationId: string, until: Date | null) => {
      if (!canEdit || !store.row('notification', notificationId)) return;
      await mutate(
        'notification.snooze',
        { notification_id: notificationId, until: until?.toISOString() ?? null },
        until ? `Snoozed until ${timeLabel(until)}` : 'Unsnoozed',
      );
    },
    [canEdit, store, mutate],
  );

  const remove = useCallback(
    async (notificationId: string) => {
      if (!canEdit || !store.row('notification', notificationId)) return;
      await mutate('notification.delete', { notification_id: notificationId }, 'Notification deleted');
    },
    [canEdit, store, mutate],
  );

  const toggleArchived = useCallback(
    async (notificationId: string) => {
      const row = store.row('notification', notificationId);
      if (!canEdit || !row) return;
      const archived = row.archived_at === null;
      await mutate(
        'notification.set_archived',
        { notification_id: notificationId, archived },
        archived ? 'Archived' : 'Moved to Inbox',
      );
    },
    [canEdit, store, mutate],
  );

  // The newest one on screen: a queued "archive all" or "delete all" never takes what arrives afterwards.
  const newestOf = useCallback(
    (listed: readonly string[]) => {
      let newest = '';
      for (const id of listed) {
        const at = store.row('notification', id)?.created_at ?? '';
        if (at > newest) newest = at;
      }
      return newest;
    },
    [store],
  );

  const archiveAll = useCallback(
    async (readOnly: boolean, listed: readonly string[]) => {
      const before = newestOf(listed);
      if (!canEdit || before === '') return;
      await mutate(
        'notification.archive_all',
        { read_only: readOnly, before },
        readOnly ? 'Archived read notifications' : 'Archived all notifications',
      );
    },
    [canEdit, newestOf, mutate],
  );

  const removeAll = useCallback(
    async (readOnly: boolean, listed: readonly string[]) => {
      const before = newestOf(listed);
      if (!canEdit || before === '') return;
      await mutate(
        'notification.delete_all',
        { read_only: readOnly, before },
        readOnly ? 'Deleted read notifications' : 'Deleted all notifications',
      );
    },
    [canEdit, newestOf, mutate],
  );

  return useMemo(
    () => ({ canEdit, markRead, toggleRead, markAllRead, snooze, remove, toggleArchived, archiveAll, removeAll }),
    [canEdit, markRead, toggleRead, markAllRead, snooze, remove, toggleArchived, archiveAll, removeAll],
  );
}
