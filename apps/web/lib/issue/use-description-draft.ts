'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { DescriptionDraft } from '../local-db';
import { useSyncEngine } from '../sync/provider';

/**
 * The description draft of an issue (ADR 0002, Conflicts): the person's text the server refused because someone else
 * changed the description meanwhile, kept on this device. `undefined` when there is none, and while no engine is
 * running (the copy is read-only until the session is confirmed).
 */
export function useDescriptionDraft(issueId: string): DescriptionDraft | undefined {
  const engine = useSyncEngine();
  const subscribe = useCallback(
    (listener: () => void) => (engine ? engine.subscribeDrafts(listener) : () => {}),
    [engine],
  );
  return useSyncExternalStore(
    subscribe,
    () => engine?.getDraft(issueId),
    () => undefined,
  );
}
