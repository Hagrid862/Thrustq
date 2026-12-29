'use client';

import { useState } from 'react';

/** One thing a list has drawn: whether it is still in the list, and whether it came after the list was first drawn. */
export type EverPresent<T> = { key: string; item: T; present: boolean; added: boolean };

/**
 * A list with what has left it kept in place, so each entry can animate in and out under its own `Presence`
 * (`present={entry.present} appear={entry.added}`): a `Presence` that has finished leaving draws nothing, so the
 * entries are not pruned. A change of `resetKey` starts over, with nothing animating (another grouping's columns, a
 * bar that was not on screen). `items` must keep its identity while it doesn't change.
 */
export function useEverPresent<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  resetKey: unknown = null,
): readonly EverPresent<T>[] {
  const fresh = () => ({
    items,
    resetKey,
    entries: items.map((item) => ({ key: keyOf(item), item, present: true, added: false })),
  });
  const [state, setState] = useState(fresh);
  if (state.resetKey !== resetKey) {
    const next = fresh();
    setState(next);
    return next.entries;
  }
  if (state.items !== items) {
    const next = { items, resetKey, entries: mergeEntries(state.entries, items, keyOf) };
    setState(next);
    return next.entries;
  }
  return state.entries;
}

/** The entries of `items` in their order, with each one that left after the entry it used to follow. */
export function mergeEntries<T>(
  previous: readonly EverPresent<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
): EverPresent<T>[] {
  const before = new Map(previous.map((entry) => [entry.key, entry]));
  const keys = new Set(items.map(keyOf));
  const merged: EverPresent<T>[] = items.map((item) => {
    const key = keyOf(item);
    return { key, item, present: true, added: before.get(key)?.added ?? !before.has(key) };
  });
  let after = -1;
  for (const entry of previous) {
    if (keys.has(entry.key)) {
      after = merged.findIndex((other) => other.key === entry.key);
      continue;
    }
    after += 1;
    // It comes back with the same motion as a new one.
    merged.splice(after, 0, { ...entry, present: false, added: true });
  }
  return merged;
}
