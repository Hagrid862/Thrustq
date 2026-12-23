'use client';

import {
  DEFAULT_DISPLAY_OPTIONS,
  type DisplayOptions,
  normalizeDisplayOptions,
  sameDisplayOptions,
} from '@thrustq/shared';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { parseStoredDisplay } from './options';

/**
 * The display options of one page (#694), per browser like the List | Board choice: `localStorage`, keyed by what the
 * page shows (`project:<id>`, `team:<id>`, `my-issues`, `view:<id>`). A saved view starts from the options it stores,
 * and what the person changes here stays on this browser until "Update view" writes it to the view. Choosing what the
 * page starts with again forgets the entry, so a later change of a view's own options shows.
 */
const KEY_PREFIX = 'thrustq:display:';

const listeners = new Set<() => void>();
/** Where storage can't be written, the choice is kept here until the page closes. */
const fallback = new Map<string, string>();

function read(key: string): string | null {
  const kept = fallback.get(key);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(`${KEY_PREFIX}${key}`);
  } catch {
    return null;
  }
}

function write(key: string, text: string | null): void {
  try {
    if (text === null) window.localStorage.removeItem(`${KEY_PREFIX}${key}`);
    else window.localStorage.setItem(`${KEY_PREFIX}${key}`, text);
    fallback.delete(key);
  } catch {
    if (text === null) fallback.delete(key);
    else fallback.set(key, text);
  }
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab changing it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export type DisplayState = {
  options: DisplayOptions;
  /** What the page starts with: the view's own options, or the default. */
  base: DisplayOptions;
  /** Whether they differ from what the page starts with: the menu offers "Reset", a saved view "Update view". */
  changed: boolean;
  /** Changes some of them. */
  update: (patch: Partial<Omit<DisplayOptions, 'version'>>) => void;
  /** Back to what the page starts with. */
  reset: () => void;
};

/** `base` is what the page starts with: a saved view's own options, or `null` for the default. */
export function useDisplayOptions(key: string | undefined, base: DisplayOptions | null = null): DisplayState {
  const stored = useSyncExternalStore(
    subscribe,
    () => (key ? read(key) : null),
    () => null,
  );
  const start = base ?? DEFAULT_DISPLAY_OPTIONS;
  const chosen = useMemo(() => parseStoredDisplay(stored), [stored]);
  const options = chosen ?? start;
  const changed = chosen !== null && !sameDisplayOptions(chosen, start);

  const update = useCallback(
    (patch: Partial<Omit<DisplayOptions, 'version'>>) => {
      if (!key) return;
      // Read now, not from the render: two changes before React renders again must both hold.
      const current = parseStoredDisplay(read(key)) ?? start;
      const next = normalizeDisplayOptions({ ...current, ...patch });
      write(key, sameDisplayOptions(next, start) ? null : JSON.stringify(next));
    },
    [key, start],
  );
  const reset = useCallback(() => {
    if (key) write(key, null);
  }, [key]);

  return useMemo(() => ({ options, base: start, changed, update, reset }), [options, start, changed, update, reset]);
}
