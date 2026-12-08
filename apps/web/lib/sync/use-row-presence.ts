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
  const storeStatus = useStoreStatus();
  const { hasCopy } = useSyncStatus();
  // Seen for this ID while mounted: if it goes now, it was taken away.
  const seen = useRef<string | null>(null);
  if (row && id) {
    seen.current = id;
    return 'found';
  }
  if (id && seen.current === id) return 'missing';
  if (!id) return 'missing';
  if (storeStatus === 'loading' || !hasCopy) return 'loading';
  return 'missing';
}
