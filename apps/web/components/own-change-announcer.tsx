'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { getAnnouncements, subscribeToAnnouncements } from '../lib/announce';

const none: ReturnType<typeof getAnnouncements> = [];

/**
 * The screen reader side of a change the person made (accessibility.md, Optimistic updates; #389): one polite live
 * region in the shell, next to `SyncAnnouncer`, always in the page. A line is added per `announce()`, so a screen reader
 * reads each one even when the text repeats. It renders empty first, so a line raised before this mounted is read too.
 */
export function OwnChangeAnnouncer() {
  const announcements = useSyncExternalStore(subscribeToAnnouncements, getAnnouncements, () => none);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
      {mounted && announcements.map((entry) => <p key={entry.id}>{entry.text}</p>)}
    </div>
  );
}
