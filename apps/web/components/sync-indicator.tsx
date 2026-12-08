'use client';

import { IconCloudOff, IconRefresh } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import type { SyncStatusState } from '../lib/sync/status';
import { Icon } from './icon';

export const OFFLINE_TEXT = 'Offline, changes will sync';
export const SYNCING_TEXT = 'Syncing…';

type Props = {
  state: SyncStatusState;
  className?: string;
};

const row = 'flex h-sidebar-item min-w-0 items-center gap-8 px-8 text-small text-text-secondary';

/**
 * `sync/indicator` (components.md; glossary, Sync indicator; F17): the calm line in the sidebar footer. Exactly two
 * texts, "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spinning only without reduced
 * motion). `idle` renders nothing visible: no wording for the synced state.
 *
 * `error` (online, but the server can't be reached or sync stopped) shows the offline line: to the person it is the
 * same situation, their changes wait in the queue and sync later. No third text (glossary).
 *
 * Accessibility (accessibility.md, Sync status): one polite live region, always in the page so its first text is
 * heard, holds only the offline line: announced once when it appears. "Syncing…" sits outside it, so it is never
 * announced on a poll.
 */
export function SyncIndicator({ state, className }: Props) {
  const offline = state === 'offline' || state === 'error';
  const syncing = state === 'syncing';
  return (
    <div className={cx('flex flex-col', className)} data-sync-state={state}>
      <div role="status" aria-live="polite">
        {offline && (
          <p className={row}>
            <Icon as={IconCloudOff} className="shrink-0" />
            <span className="min-w-0 truncate">{OFFLINE_TEXT}</span>
          </p>
        )}
      </div>
      {syncing && (
        <p className={row}>
          <Icon as={IconRefresh} className="shrink-0 motion-safe:animate-spin" />
          <span className="min-w-0 truncate">{SYNCING_TEXT}</span>
        </p>
      )}
    </div>
  );
}
