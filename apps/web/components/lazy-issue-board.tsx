'use client';

import { type ComponentProps, useCallback, useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { EmptyState } from './empty-state';
import type { IssueBoard } from './issue-board';
import { SkeletonList } from './skeleton-list';

type Board = typeof IssueBoard;

let loaded: Board | undefined;
let loading: Promise<void> | undefined;

/**
 * Fetches the board's code: the board and its drag library are not in a page's first load (#609). Safe to call again,
 * and a load that failed is tried anew. The List | Board switch calls it as soon as it is drawn, so the code is there,
 * and kept for offline (the shell worker), before the person asks for the board.
 */
export function loadIssueBoard(): Promise<void> {
  loading ??= import('./issue-board').then(
    (module) => {
      loaded = module.IssueBoard;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * `IssueBoard`, loaded on demand. Once the code is there it renders in the same pass as before, so coming back from an
 * issue finds the selected card at once (F9). While it is on the way the list's skeleton shows. When it can't be fetched
 * (offline, and never loaded on this build) the board's place says so and offers a reload; the connection coming back
 * loads it without one. Nothing is lost either way: a board holds no text of its own.
 */
export function LazyIssueBoard(props: ComponentProps<Board>) {
  const [Loaded, setLoaded] = useState(() => loaded);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    loadIssueBoard().then(
      () => {
        setFailed(false);
        setLoaded(() => loaded);
      },
      (error: unknown) => {
        // Offline is expected, and the message says it. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
        setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    if (!Loaded) load();
  }, [Loaded, load]);

  useEffect(() => {
    if (!failed) return;
    window.addEventListener('online', load);
    return () => window.removeEventListener('online', load);
  }, [failed, load]);

  if (Loaded) return <Loaded {...props} />;
  if (!failed) return <SkeletonList />;
  // Online, a reload also gets past a file an older build no longer has. Offline it would only leave the page.
  return <EmptyState kind="load-error" onReload={() => (navigator.onLine ? window.location.reload() : load())} />;
}
