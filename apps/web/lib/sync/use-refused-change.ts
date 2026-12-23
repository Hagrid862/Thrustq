import { useSyncStatus } from './provider';
import type { RefusedChange } from './refused';

/**
 * The change the server refuses (#678), of the confirmed person's copy only; `null` without one or without an engine,
 * and once sync stopped for another reason: a discard would not end it, and its own line says what will.
 */
export function useRefusedChange(): RefusedChange | null {
  const { stopped, refused } = useSyncStatus();
  return refused && (stopped === null || stopped === 'refused') ? refused : null;
}
