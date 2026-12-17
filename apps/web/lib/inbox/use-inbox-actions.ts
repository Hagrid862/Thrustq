'use client';

import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useStore } from '../store';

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
};

/**
 * The three changes of the Inbox as the sync engine's mutations (`notification.mark_read`, `.mark_unread`,
 * `.mark_all_read`). The optimistic change is in the store before a call returns, so the dot, the count and the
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

  return useMemo(() => ({ canEdit, markRead, toggleRead, markAllRead }), [canEdit, markRead, toggleRead, markAllRead]);
}
