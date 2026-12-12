'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { routes } from '../routes';

/**
 * Keeps the address of the open issue canonical (#114, D4): the issue's UUID, or an old ID it had before a move, is
 * replaced by its current ID (`WEB-42`), so a link someone copies is the one that reads well and a bookmark of an old ID
 * keeps working. It runs on the local copy, so it works offline; an issue the copy doesn't hold is Not found and never
 * gets here, so nothing says whether an old ID existed.
 *
 * `replace`, not `push`: Back goes to the page before, not to the address that redirected. The issue shows while the
 * address changes, so there is no flash of Not found. The query string and the hash are kept. When a pull moves the
 * issue while it is open, its current ID in the address becomes an old one and this sends the person to the new one.
 */
export function useCanonicalIssueAddress(workspace: string, issueRef: string, canonicalRef: string | null): void {
  const router = useRouter();
  useEffect(() => {
    if (!canonicalRef || canonicalRef === issueRef) return;
    router.replace(`${routes.issue(workspace, canonicalRef)}${window.location.search}${window.location.hash}`);
  }, [router, workspace, issueRef, canonicalRef]);
}
