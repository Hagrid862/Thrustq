'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { onWorkspacesRemembered, parseWorkspaces, rememberedWorkspacesText } from '../sync/identity-hint';

/**
 * The workspaces of whoever is signed in, as `GET /api/auth/me` last answered (#716): there at once, offline too.
 * `null` before any answer was kept, and on the server.
 */
export function useWorkspaces() {
  const text = useSyncExternalStore(onWorkspacesRemembered, rememberedWorkspacesText, () => null);
  return useMemo(() => parseWorkspaces(text), [text]);
}

/** Opens another workspace with a full page load, so nothing of this one stays in memory. */
export function openWorkspacePage(path: string): void {
  window.location.assign(path);
}
