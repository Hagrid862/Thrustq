'use client';

import { useSyncExternalStore } from 'react';

/** How a project's issues are laid out (F9): the list, or the board. */
export type ProjectLayout = 'list' | 'board';

export const DEFAULT_LAYOUT: ProjectLayout = 'list';

const KEY_PREFIX = 'thrustq:project-layout:';
const keyOf = (projectId: string) => `${KEY_PREFIX}${projectId}`;

/** Anything but `board` is the list: a value from an older build, or one somebody edited, never breaks the page. */
export function parseLayout(value: string | null | undefined): ProjectLayout {
  return value === 'board' ? 'board' : DEFAULT_LAYOUT;
}

/**
 * The chosen layout of a project, per browser (F9 step 5, #111): `localStorage`, keyed by the project. Per account
 * (and across devices) arrives with the saved views (#24). Blocked or full storage reads as the list and writes
 * nothing; the choice then lasts until the page closes only.
 */
export function readLayout(projectId: string): ProjectLayout {
  try {
    return parseLayout(window.localStorage.getItem(keyOf(projectId)));
  } catch {
    return DEFAULT_LAYOUT;
  }
}

const listeners = new Set<() => void>();
/** Where storage can't be written, the choice is kept here so the switch still works until the page closes. */
const fallback = new Map<string, ProjectLayout>();

export function writeLayout(projectId: string, layout: ProjectLayout): void {
  try {
    window.localStorage.setItem(keyOf(projectId), layout);
    fallback.delete(projectId);
  } catch {
    fallback.set(projectId, layout);
  }
  for (const listener of listeners) listener();
}

function currentLayout(projectId: string): ProjectLayout {
  return fallback.get(projectId) ?? readLayout(projectId);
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

/**
 * The project's remembered layout and its setter. The server and the first client render say `list` (storage is
 * not there yet); a remembered board takes over right after hydration.
 */
export function useProjectLayout(projectId: string | undefined) {
  const layout = useSyncExternalStore(
    subscribe,
    () => (projectId ? currentLayout(projectId) : DEFAULT_LAYOUT),
    () => DEFAULT_LAYOUT,
  );
  const setLayout = (next: ProjectLayout) => {
    if (projectId) writeLayout(projectId, next);
  };
  return [layout, setLayout] as const;
}
