'use client';

/**
 * Whether the row a page shows is there (#168, purge UX; F15 step 4): "An open issue in that project switches to
 * Not found". A page that shows one issue or project asks `useRowPresence` and renders `RowGate`, which ends in the
 * shell's Not found when the row is missing: never a crash, never a stale view.
 */
import type { SyncEntity } from '@thrustq/shared';
import { useRef } from 'react';
import { useRow, useStoreStatus } from '../store/hooks';
import { useSyncStatus } from './provider';

/**
 * `found`: the row is in the store. `missing`: it was there and went (purged, deleted, its create rolled back), or the
 * local copy is complete and doesn't have it (doesn't exist, or no access: the same answer). `loading`: the copy is
 * still being read or hasn't had its first pull, so a missing row may still come.
 */
export type RowPresence = 'loading' | 'found' | 'missing';

export function useRowPresence(entity: SyncEntity, id: string | null | undefined): RowPresence {
  const row = useRow(entity, id);
  return usePresence(row !== undefined, id);
}

/**
 * `useRowPresence` for a page that finds its row some other way (an issue by its ID): whether it was found, and
 * `key` names what is looked for, so a page that moves to another one starts again.
 */
export function usePresence(found: boolean, key: string | null | undefined): RowPresence {
  const storeStatus = useStoreStatus();
  const { hasCopy } = useSyncStatus();
  // Seen for this key while mounted: if it goes now, it was taken away.
  const seen = useRef<string | null>(null);
  if (found && key) {
    seen.current = key;
    return 'found';
  }
  if (key && seen.current === key && hasCopy) return 'missing';
  if (!key) return 'missing';
  // Without a copy nothing can be said: a `reset` empties it until the next first sync, which may bring the row back.
  if (storeStatus === 'loading' || !hasCopy) return 'loading';
  return 'missing';
}
