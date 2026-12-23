import { useSyncStatus } from './provider';
import type { RefusedChange } from './refused';

/**
 * The change the server refuses (#678), of the confirmed person's copy only; `null` without one or without an engine,
 * and once sync stopped for another reason that a discard would not end.
 */
export function useRefusedChange(): RefusedChange | null {
  const { stopped, refused } = useSyncStatus();
  return refused && (stopped === null || stopped === 'refused' || stopped === 'client_error') ? refused : null;
}
