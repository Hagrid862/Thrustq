/**
 * The last things a person searched for (#706), per account and workspace, in this browser only: the search page and
 * the search step of the command menu list them. It is what the person typed, so sign-out forgets it.
 */
'use client';

import { useMemo, useSyncExternalStore } from 'react';

const PREFIX = 'thrustq:recent-searches:';
export const MAX_RECENT_SEARCHES = 8;
/** A search longer than this is not one to type again from a list. */
const MAX_LENGTH = 200;

export type RecentOwner = { userId: string; workspaceId: string };

const keyOf = ({ userId, workspaceId }: RecentOwner) => `${PREFIX}${userId}:${workspaceId}`;

/** The stored list, newest first. Anything that is not a list of texts reads as none. */
export function parseRecentSearches(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter((entry): entry is string => typeof entry === 'string' && entry !== '')
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function readRaw(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function write(owner: RecentOwner, searches: readonly string[]): void {
  try {
    if (searches.length === 0) window.localStorage.removeItem(keyOf(owner));
    else window.localStorage.setItem(keyOf(owner), JSON.stringify(searches));
  } catch {
    // Storage that can't be written keeps no history; searching works without it.
  }
  notify();
}

export function recentSearches(owner: RecentOwner): string[] {
  return parseRecentSearches(readRaw(keyOf(owner)));
}

/** Puts `text` on top, once: the same words in another case are the same search. */
export function addRecentSearch(owner: RecentOwner, text: string): void {
  const search = text.trim().slice(0, MAX_LENGTH);
  if (!search) return;
  const others = recentSearches(owner).filter((other) => other.toLowerCase() !== search.toLowerCase());
  write(owner, [search, ...others].slice(0, MAX_RECENT_SEARCHES));
}

export function removeRecentSearch(owner: RecentOwner, text: string): void {
  write(
    owner,
    recentSearches(owner).filter((other) => other !== text),
  );
}

export function clearRecentSearches(owner: RecentOwner): void {
  write(owner, []);
}

/** Every history but those of `keep`: sign-out, and another account signing in on this browser. */
export function forgetRecentSearches(keep: readonly RecentOwner[] = []): void {
  try {
    const kept = new Set(keep.map(keyOf));
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(PREFIX) && !kept.has(key)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Nothing to forget where storage can't be reached.
  }
  notify();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The history of the person on this workspace; none until both are known. */
export function useRecentSearches(owner: RecentOwner | null): readonly string[] {
  const key = owner ? keyOf(owner) : null;
  const raw = useSyncExternalStore(
    subscribe,
    () => (key ? readRaw(key) : ''),
    () => '',
  );
  return useMemo(() => parseRecentSearches(raw), [raw]);
}
