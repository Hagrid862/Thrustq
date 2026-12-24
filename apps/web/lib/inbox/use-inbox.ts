'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '../store';
import { selectInboxIds, selectNextWake, selectUnreadInboxCount } from '../store/inbox';

/** The longest delay a timer takes; a longer snooze is waited for in several steps. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * The time the Inbox is read at. It moves on when the next snoozed notification is due (#704), so it comes back by
 * itself, and when the tab is looked at again, as a sleeping machine's timers are late.
 */
function useInboxClock(userId: string | null | undefined): string {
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
export function useInboxIds(userId: string | null | undefined): string[] {
  const now = useInboxClock(userId);
  return useQuery(`inbox:${userId}:${now}`, (query) => (userId ? selectInboxIds(query, userId, now) : []));
}

/** How many of them are unread: the count next to Inbox in the sidebar. */
export function useUnreadInboxCount(userId: string | null | undefined): number {
  const now = useInboxClock(userId);
  return useQuery(`inbox-unread:${userId}:${now}`, (query) =>
    userId ? selectUnreadInboxCount(query, userId, now) : 0,
  );
}
