'use client';

import { IconCloudOff, IconRefresh } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import { RELOAD_TEXT } from '../lib/sync/connection-guard';
import type { RefusedChange } from '../lib/sync/refused';
import type { SyncStatusState } from '../lib/sync/status';
import { Icon } from './icon';
import { RefusedChangeLine } from './refused-change';

export const OFFLINE_TEXT = 'Offline, changes will sync';
export const SYNCING_TEXT = 'Syncing…';
export const STOPPED_TEXT = RELOAD_TEXT;

type Props = {
  state: SyncStatusState;
  /** Sync stopped for good and only a reload starts it again (`needsReload`). */
  stopped?: boolean;
  /** The change the server refuses (#678): its line takes the place of the others. */
  refused?: RefusedChange | null;
  /**
   * Below `xl` the words leave the screen and stay for a screen reader: a narrower header keeps its room for the
   * title and the actions. The `title` carries the words for a long press or a pointer. A stopped sync is never drawn this way.
   */
  compact?: boolean;
  className?: string;
};

const line = 'flex min-w-0 items-center gap-8 px-8 text-small text-text-secondary';
const row = cx(line, 'h-sidebar-item');

/**
 * `sync/indicator` (components.md; glossary, Sync indicator; F17): the calm line in the sidebar footer. "Offline,
 * changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spinning only without reduced motion). `idle` renders
 * nothing visible: no wording for the synced state.
 *
 * The same line is drawn again in the header card (`ShellSyncIndicator`) wherever the sidebar is not on the screen:
 * collapsed, or below 1024 px (#441).
 *
 * `error` (online, but the server can't be reached or sync stopped) shows the offline line: to the person it is the
 * same situation, their changes wait in the queue and sync later.
 *
 * `stopped` is the one other case (#671): nothing syncs until the page is reloaded, so the line promises nothing and says
 * "Sync stopped. Reload the page.", offline too.
 *
 * `refused` is a change the server refuses (#678): "Sync stopped. A change couldn’t be sent." with "Review change",
 * until the person discards it (`RefusedChangeLine`).
 *
 * Accessibility (accessibility.md, Sync status): this is the visual line, in the sidebar (which is `inert` when
 * collapsed and hidden below 1024 px) or in the header. It is not a live region: `SyncAnnouncer` in the shell says the offline line,
 * once, wherever the sidebar is. "Syncing…" is never announced on a poll.
 */
export function SyncIndicator({ state, stopped: halted = false, refused, compact = false, className }: Props) {
  const stopped = halted && !refused;
  const offline = !refused && !stopped && (state === 'offline' || state === 'error');
  const syncing = !refused && !stopped && state === 'syncing';
  return (
    <div className={cx('flex flex-col', className)} data-sync-state={state}>
      {refused && <RefusedChangeLine change={refused} />}
      {offline && (
        // In the sidebar the words wrap when it is narrow; in the header they stay on one line.
        <p
          className={compact ? cx(row, 'max-xl:px-4') : cx(line, 'min-h-sidebar-item py-4')}
          title={compact ? OFFLINE_TEXT : undefined}
        >
          <Icon as={IconCloudOff} className="shrink-0" />
          <span className={cx('min-w-0', compact && 'truncate max-xl:sr-only')}>{OFFLINE_TEXT}</span>
        </p>
      )}
      {stopped && (
        // Never cut off: the words say what to do. They wrap where the sidebar is narrow.
        <p className={cx(line, 'min-h-sidebar-item py-4')}>
          <Icon as={IconCloudOff} className="shrink-0" />
          <span className="min-w-0">{STOPPED_TEXT}</span>
        </p>
      )}
      {syncing && (
        <p className={cx(row, compact && 'max-xl:px-4')} title={compact ? SYNCING_TEXT : undefined}>
          <Icon as={IconRefresh} className="shrink-0 motion-safe:animate-spin" />
          <span className={cx('min-w-0 truncate', compact && 'max-xl:sr-only')}>{SYNCING_TEXT}</span>
        </p>
      )}
    </div>
  );
}
