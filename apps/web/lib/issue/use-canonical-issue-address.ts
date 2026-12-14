'use client';

import { useEffect } from 'react';
import { routes } from '../routes';

/**
 * Keeps the address of the open issue canonical (#114, D4): the issue's UUID, or an old ID it had before a move, is
 * replaced by its current ID (`WEB-42`), so a link someone copies is the one that reads well and a bookmark of an old ID
 * keeps working. It runs on the local copy, so it works offline; an issue the copy doesn't hold is Not found and never
 * gets here, so nothing says whether an old ID existed.
 *
 * It uses `history.replaceState`, which Next integrates with its router (it updates `usePathname` and the shared
 * address), and not `router.replace`: that would fetch the page for the new `[issue]` value from the server, which fails
 * offline, and would remount the page, losing a title or a description being typed. The page keeps showing the issue by
 * the reference it was opened with, which still resolves (aliases are never deleted). It replaces, not pushes, so Back
 * goes to the page before. The query string and the hash are kept. When a pull moves the issue while it is open, its
 * current ID in the address becomes an old one and this writes the new one.
 */
export function useCanonicalIssueAddress(workspace: string, canonicalRef: string | null): void {
  useEffect(() => {
    if (!canonicalRef) return;
    const path = routes.issue(workspace, canonicalRef);
    if (window.location.pathname === path) return;
    window.history.replaceState(null, '', `${path}${window.location.search}${window.location.hash}`);
  }, [workspace, canonicalRef]);
}
