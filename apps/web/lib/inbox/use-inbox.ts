'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '../store';
import {
  type InboxFilterOptions,
  selectInboxFilterOptions,
  selectInboxIds,
  selectInboxTimes,
  selectNextWake,
  selectUnreadInboxCount,
} from '../store/inbox';
import type { InboxFilters } from './filters';

/** The longest delay a timer takes; a longer snooze is waited for in several steps. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * The time the Inbox is read at. It moves on when the next snoozed notification is due (#704), so it comes back by
 * itself, and when the tab is looked at again, as a sleeping machine's timers are late.
 */
export function useInboxClock(userId: string | null | undefined): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  const next = useQuery(`inbox-wake:${userId}:${now}`, (query) => (userId ? selectNextWake(query, userId, now) : null));
  useEffect(() => {
    if (next === null) return;
    const tick = () => setNow(new Date().toISOString());
    const wait = Math.max(Date.parse(next) - Date.parse(now), 0);
    const left = Math.max(Date.parse(next) - Date.now(), 0);
    // Past the longest delay the clock moves on and waits again, `now` being part of what restarts the wait.
    const timer = setTimeout(tick, Math.min(Math.min(left, wait) + 20, MAX_DELAY));
    const seen = () => {
      if (document.visibilityState === 'visible' && Date.now() >= Date.parse(next)) tick();
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [next, now]);
  return now;
}

/** The notifications the Inbox shows for a person, newest first (the in-app switch and visibility rules, `store/inbox.ts`). */
export function useInboxIds(userId: string | null | undefined, filters?: InboxFilters): string[] {
  const now = useInboxClock(userId);
  const key = `inbox:${userId}:${now}:${filters ? JSON.stringify(filters) : ''}`;
  return useQuery(key, (query) => (userId ? selectInboxIds(query, userId, now, filters) : []));
}

/** When each of the listed notifications is shown at, which is the day it stands under. */
export function useInboxTimes(userId: string | null | undefined, ids: readonly string[], now: string): string[] {
  return useQuery(`inbox-times:${userId}:${now}:${ids.join()}`, (query) =>
    userId ? selectInboxTimes(query, userId, ids, now) : [],
  );
}

const NO_OPTIONS: InboxFilterOptions = { from: [], team: [], project: [] };

/** The people, teams and projects the Inbox can be narrowed to (#704). */
export function useInboxFilterOptions(userId: string | null | undefined): InboxFilterOptions {
  return useQuery(`inbox-options:${userId}`, (query) =>
    userId ? selectInboxFilterOptions(query, userId) : NO_OPTIONS,
  );
}

/** How many of them are unread: the count next to Inbox in the sidebar. */
export function useUnreadInboxCount(userId: string | null | undefined): number {
  const now = useInboxClock(userId);
  return useQuery(`inbox-unread:${userId}:${now}`, (query) =>
    userId ? selectUnreadInboxCount(query, userId, now) : 0,
  );
}
