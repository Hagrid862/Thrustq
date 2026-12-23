'use client';

import { REFUSED_TEXT } from '../lib/sync/connection-guard';
import { useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { OFFLINE_TEXT, STOPPED_TEXT } from './sync-indicator';
import { WAITING_TEXT } from './waiting-notice';

/**
 * The screen reader side of the sync indicator (accessibility.md, Sync status; F17). One polite live region in the
 * shell, always in the page: the sidebar's line is `inert` or `display: none` when the sidebar is collapsed or below
 * 1024 px, and a live region there is not heard. The header's indicator (#441) is not a live region either. "Offline, changes will sync" is announced once, when it appears;
 * `error` is the same line to the person, so offline to error stays quiet. A sync stopped for good has its own line,
 * announced once too, and so
 * is a change the server refuses (#678). "Syncing…" and the synced state are never announced. A new device that is told to wait for its
 * first sync hears the same sentence the page shows (`WaitingNotice`).
 */
export function SyncAnnouncer() {
  const { state, stopped, waiting } = useSyncStatus();
  const refused = useRefusedChange();
  const offline = state === 'offline' || state === 'error';
  const text = refused
    ? REFUSED_TEXT
    : needsReload(stopped)
      ? STOPPED_TEXT
      : offline
        ? OFFLINE_TEXT
        : waiting
          ? WAITING_TEXT
          : '';
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}
