'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { type InboxFilters, isInboxFiltering, NO_INBOX_FILTERS, parseInboxFilters } from './filters';

const KEY_PREFIX = 'thrustq:inbox-filters:';

const listeners = new Set<() => void>();
/** Where storage can't be written, the choice is kept here until the page closes. */
const fallback = new Map<string, string>();

function read(workspace: string): string | null {
  const kept = fallback.get(workspace);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(`${KEY_PREFIX}${workspace}`);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab changing it.
  window.addEventListener('storage', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The Inbox filters of this browser, and how to set them. A server render has none. */
export function useInboxFilters(workspace: string): [InboxFilters, (next: InboxFilters) => void] {
  const text = useSyncExternalStore(
    subscribe,
    () => read(workspace),
    () => null,
  );
  const filters = useMemo(() => parseInboxFilters(text), [text]);
  const set = useCallback(
    (next: InboxFilters) => {
      const value = isInboxFiltering(next) ? JSON.stringify(next) : null;
      try {
        if (value === null) window.localStorage.removeItem(`${KEY_PREFIX}${workspace}`);
        else window.localStorage.setItem(`${KEY_PREFIX}${workspace}`, value);
        fallback.delete(workspace);
      } catch {
        fallback.set(workspace, value ?? JSON.stringify(NO_INBOX_FILTERS));
      }
      for (const listener of listeners) listener();
    },
    [workspace],
  );
  return [filters, set];
}
