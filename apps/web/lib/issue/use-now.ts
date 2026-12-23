'use client';

import { useSyncExternalStore } from 'react';
import { relativeTime } from './relative-time';

/** How often relative times are redrawn. A minute is the finest unit they show. */
export const NOW_TICK_MS = 60_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
/** The clock rounded down to the minute: it is the same on every read within a render, which a snapshot must be. */
const minute = () => Math.floor(Date.now() / NOW_TICK_MS) * NOW_TICK_MS;
let current = minute();

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    current = minute();
    timer = setInterval(() => {
      current = minute();
      for (const notify of listeners) notify();
    }, NOW_TICK_MS);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

// With nobody subscribed `current` is as old as the last tick: read the clock instead.
const snapshot = () => (listeners.size === 0 ? minute() : current);

/** The current time in ms, redrawn once a minute and shared by every caller: one timer for the whole page. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * `relativeTime` of a moment on the same clock, for a page with thousands of times on it: a caller is drawn again only
 * when its words change, which for most of a long thread is not on every tick.
 */
export function useRelativeTime(iso: string): string {
  const read = () => relativeTime(iso, new Date(snapshot()));
  return useSyncExternalStore(subscribe, read, read);
}
