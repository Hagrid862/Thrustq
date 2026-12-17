'use client';

import { useQuery } from '../store';
import { selectInboxIds, selectUnreadInboxCount } from '../store/inbox';

/** The notifications the Inbox shows for a person, newest first (the in-app switch and visibility rules, `store/inbox.ts`). */
export function useInboxIds(userId: string | null | undefined): string[] {
  return useQuery(`inbox:${userId}`, (query) => (userId ? selectInboxIds(query, userId) : []));
}

/** How many of them are unread: the count next to Inbox in the sidebar. */
export function useUnreadInboxCount(userId: string | null | undefined): number {
  return useQuery(`inbox-unread:${userId}`, (query) => (userId ? selectUnreadInboxCount(query, userId) : 0));
}
