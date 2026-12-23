'use client';

import { IconRefresh } from '@tabler/icons-react';
import { useSyncStatus } from '../lib/sync/provider';
import { Icon } from './icon';

export const WAITING_TEXT = 'The server is busy. Your workspace will load here when it is your turn.';

/**
 * Over the loading state of a page on a new device, while the API has too much to do to send its first sync yet (#629;
 * F17). On every width, unlike the words of the sync indicator. Not a live region: `SyncAnnouncer` says it.
 */
export function WaitingNotice() {
  const { waiting } = useSyncStatus();
  if (!waiting) return null;
  return (
    <p className="m-0 flex items-center gap-8 px-12 py-8 text-small text-text-secondary">
      <Icon as={IconRefresh} className="shrink-0" />
      <span className="min-w-0">{WAITING_TEXT}</span>
    </p>
  );
}
