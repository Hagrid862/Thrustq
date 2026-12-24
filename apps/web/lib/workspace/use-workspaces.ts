'use client';

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { onWorkspacesRemembered, parseWorkspaces, rememberedWorkspacesText } from '../sync/identity-hint';
import { readUnread } from './unread';

/**
 * The workspaces of whoever is signed in, as `GET /api/auth/me` last answered (#716): there at once, offline too.
 * `null` before any answer was kept, and on the server.
 */
export function useWorkspaces() {
  const text = useSyncExternalStore(onWorkspacesRemembered, rememberedWorkspacesText, () => null);
  return useMemo(() => parseWorkspaces(text), [text]);
}

/** The unread counts of the person's workspaces, as of the last call of `refresh`. */
export function useUnreadByWorkspace() {
  const [unread, setUnread] = useState<ReadonlyMap<string, number>>(new Map());
  const refresh = useCallback(() => void readUnread().then(setUnread), []);
  return [unread, refresh] as const;
}

/** Opens another workspace with a full page load, so nothing of this one stays in memory. */
export function openWorkspacePage(path: string): void {
  window.location.assign(path);
}
