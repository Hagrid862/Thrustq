'use client';

import { IconCloudOff, IconRefresh } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import type { SyncStatusState } from '../lib/sync/status';
import { Icon } from './icon';

export const OFFLINE_TEXT = 'Offline, changes will sync';
export const SYNCING_TEXT = 'Syncing…';

type Props = {
  state: SyncStatusState;
  /**
   * Below 768 px the words leave the screen and stay for a screen reader: the 48 px phone header has room for the icon
   * only. The `title` carries the words for a long press or a pointer.
   */
  compact?: boolean;
  className?: string;
};

const row = 'flex h-sidebar-item min-w-0 items-center gap-8 px-8 text-small text-text-secondary';

/**
 * `sync/indicator` (components.md; glossary, Sync indicator; F17): the calm line in the sidebar footer. Exactly two
 * texts, "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spinning only without reduced
 * motion). `idle` renders nothing visible: no wording for the synced state.
 *
 * The same line is drawn again in the header card (`ShellSyncIndicator`) wherever the sidebar is not on the screen:
 * collapsed, or below 1024 px (#441).
 *
 * `error` (online, but the server can't be reached or sync stopped) shows the offline line: to the person it is the
 * same situation, their changes wait in the queue and sync later. No third text (glossary).
 *
 * Accessibility (accessibility.md, Sync status): this is the visual line, in the sidebar (which is `inert` when
 * collapsed and hidden below 1024 px) or in the header. It is not a live region: `SyncAnnouncer` in the shell says the offline line,
 * once, wherever the sidebar is. "Syncing…" is never announced on a poll.
 */
export function SyncIndicator({ state, compact = false, className }: Props) {
  const offline = state === 'offline' || state === 'error';
  const syncing = state === 'syncing';
  return (
    <div className={cx('flex flex-col', className)} data-sync-state={state}>
      {offline && (
        <p className={row} title={compact ? OFFLINE_TEXT : undefined}>
          <Icon as={IconCloudOff} className="shrink-0" />
          <span className={cx('min-w-0 truncate', compact && 'max-md:sr-only')}>{OFFLINE_TEXT}</span>
        </p>
      )}
      {syncing && (
        <p className={row} title={compact ? SYNCING_TEXT : undefined}>
          <Icon as={IconRefresh} className="shrink-0 motion-safe:animate-spin" />
          <span className={cx('min-w-0 truncate', compact && 'max-md:sr-only')}>{SYNCING_TEXT}</span>
        </p>
      )}
    </div>
  );
}
