'use client';

import { type ComponentProps, useCallback, useEffect, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import { restoreLostFocus } from '../lib/focus';
import { safeReportError } from '../lib/report-error';
import { EmptyState } from './empty-state';
import type { IssueBoard } from './issue-board';
import { SkeletonList } from './skeleton-list';

type Board = typeof IssueBoard;

/** When a load that failed is tried again, without being asked: a short drop is over by one of these. */
export const RETRY_AFTER_MS: readonly number[] = [1_000, 5_000, 30_000];
/** How long, at least, a retry the person asked for shows that it is trying: offline it fails at once. */
const TRYING_MS = 400;
/** How long the server has to answer before it counts as out of reach. */
const SERVER_WAIT_MS = 5_000;

const FAILED = "This couldn't be loaded.";
const FAILED_AGAIN = "This still couldn't be loaded. Check your connection.";

let loaded: Board | undefined;
let loading: Promise<void> | undefined;

/**
 * Fetches the board's code: the board and its drag library are not in a page's first load (#609). Safe to call again,
 * and a load that failed is tried anew.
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
 * Loads the board's code and keeps at it after a failure: a few times more, and whenever the connection returns. The
 * List | Board switch calls it as soon as it is drawn, so the code is there, and kept for offline (the shell worker),
 * before the person asks for the board. Returns how to stop.
 */
export function keepLoadingIssueBoard(
  onLoaded: () => void = () => {},
  onFailed: (error: unknown) => void = () => {},
): () => void {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = () => {
    loadIssueBoard().then(
      () => {
        if (!stopped) onLoaded();
      },
      (error: unknown) => {
        if (stopped) return;
        onFailed(error);
        clearTimeout(timer);
        const wait = RETRY_AFTER_MS[failures++];
        if (wait !== undefined) timer = setTimeout(attempt, wait);
      },
    );
  };
  window.addEventListener('online', attempt);
  attempt();
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('online', attempt);
  };
}

/** Whether the server answers for this address now. The shell worker leaves a `HEAD` alone, so it really asks. */
async function serverAnswers() {
  try {
    const init = { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(SERVER_WAIT_MS) } as const;
    return (await fetch(window.location.href, init)).ok;
  } catch {
    return false;
  }
}

/** The board's one tab stop, or the switch that chose the board where it has no card. */
function focusBoard() {
  const card = document.querySelector<HTMLElement>('[data-selection-item][tabindex="0"]');
  (card ?? document.querySelector<HTMLElement>('[role="radiogroup"][aria-label="View"] input:checked'))?.focus();
}

/**
 * `IssueBoard`, loaded on demand. Once the code is there it renders in the same pass as before, so coming back from an
 * issue finds the selected card at once (F9). While it is on the way the list's skeleton shows. When it can't be fetched
 * the board's place says so, aloud too, and offers a reload; it keeps trying by itself, and the connection coming back
 * loads it. Nothing is lost either way: a board holds no text of its own.
 */
export function LazyIssueBoard(props: ComponentProps<Board>) {
  const [Loaded, setLoaded] = useState(() => loaded);
  const [failure, setFailure] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** Focus was on what the board replaces: it goes on to the board, not to `body` (WCAG 2.4.3). */
  const refocus = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const arrived = useCallback(() => {
    refocus.current ||= box.current?.contains(document.activeElement) ?? false;
    setLoaded(() => loaded);
  }, []);

  useEffect(() => {
    if (Loaded) return;
    let reported = false;
    return keepLoadingIssueBoard(arrived, (error) => {
      // Offline is expected, and the message says it. Anything else is worth knowing, once.
      if (!reported && navigator.onLine) safeReportError(error);
      reported = true;
      setFailure((shown) => shown ?? FAILED);
    });
  }, [Loaded, arrived]);

  // Said as it appears (WCAG 4.1.3). A retry that fails again says so from `reload`, each time it is asked for.
  const failed = failure !== null;
  useEffect(() => {
    if (failed) announce(FAILED);
  }, [failed]);

  useEffect(() => {
    if (!Loaded || !refocus.current) return;
    refocus.current = false;
    restoreLostFocus(focusBoard);
  }, [Loaded]);

  /**
   * The code is asked for again first. Only if that fails and the server answers is the page reloaded, which gets past a
   * file that a new build no longer has; a reload without the server would leave the page for another.
   */
  const reload = async () => {
    if (trying) return;
    setTrying(true);
    const shown = new Promise((resolve) => setTimeout(resolve, TRYING_MS));
    try {
      await loadIssueBoard();
      if (mounted.current) arrived();
    } catch {
      await shown;
      const answers = await serverAnswers();
      // The person may have gone to the list meanwhile: nothing is reloaded under them.
      if (!mounted.current) return;
      if (answers) return window.location.reload();
      setTrying(false);
      setFailure(FAILED_AGAIN);
      announce(FAILED_AGAIN);
    }
  };

  if (Loaded) return <Loaded {...props} />;
  if (failure === null) return <SkeletonList />;
  return (
    <div ref={box} className="contents">
      <EmptyState kind="load-error" sentence={failure} pending={trying} onReload={() => void reload()} />
    </div>
  );
}
