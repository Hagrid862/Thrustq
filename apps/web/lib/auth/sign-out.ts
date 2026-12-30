import { forgetLegacyDashboards } from '../insights/dashboard';
import { clearCommentDrafts } from '../issue/comment-drafts';
import { clearRecentIssues } from '../issue/recent';
import { clearTrails } from '../issue/trail';
import { clearKeptForms } from '../kept-forms';
import { countUnsentChanges, deleteAllLocalDatabases } from '../local-db';
import { forgetQuick } from '../markdown/quick';
import { removeShell } from '../offline/register';
import { forgetPushOwner } from '../push/owner';
import { forgetRecentSearches } from '../search/recent';
import { clearAppPages } from '../settings/return';
import type { SyncEngine } from '../sync/engine';
import { clearIdentityHints } from '../sync/start';
import { endSession } from './end-session';
import { takeDiscarded } from './forget-others';
import { signInRoute } from './return-to';
import { announceSignOut, clearSignOutPending, isSignOutPending, markSignOutPending } from './sign-out-state';

/** How long sign-out waits for the queue to be sent before it counts what is left. */
export const FLUSH_TIMEOUT_MS = 8000;

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** A running engine, as far as sign-out needs it. */
type Engine = Pick<SyncEngine, 'push' | 'close'>;

type PrepareOptions = {
  /** For tests. Defaults to the browser's connection. */
  online?: () => boolean;
  timeoutMs?: number;
  /** For tests. Counts what is still queued in every local database. */
  count?: () => Promise<number>;
};

/**
 * Pushes, ending the backoff of a failed request: the person leaves now, so it is tried now. What is still held (a
 * `Retry-After`, the wait after an `error` result) is waited out when it ends before `deadline`, so sign-out doesn't
 * count as lost what a moment's wait would send.
 */
async function flush(engine: Pick<SyncEngine, 'push'>, deadline: number): Promise<void> {
  let outcome = await engine.push({ endBackoff: true });
  while (outcome.status === 'waiting' && outcome.retryAt < deadline) {
    const wait = Math.max(0, outcome.retryAt - Date.now());
    await new Promise((resolve) => setTimeout(resolve, wait));
    outcome = await engine.push();
  }
}

/**
 * The first half of sign-out (F21, ADR 0002 point 3): online, send the queue first. Then count the changes that
 * would be lost, in every local database: offline, with no running engine (the session is not confirmed), after a
 * push that failed or didn't finish in time. `0` means nothing is lost and sign-out needs no warning.
 */
export async function prepareSignOut(
  engine: Pick<SyncEngine, 'push'> | null,
  { online = browserOnline, timeoutMs = FLUSH_TIMEOUT_MS, count = countUnsentChanges }: PrepareOptions = {},
): Promise<number> {
  if (engine && online()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    // `push` never rejects; the race only ends the wait for one that hangs.
    await Promise.race([flush(engine, Date.now() + timeoutMs), timedOut]);
    clearTimeout(timer);
  }
  return count();
}

type SignOutOptions = {
  /** For tests. Deletes every local database. */
  deleteAll?: () => Promise<void>;
  /** For tests. Deletes what the shell worker kept (#457). */
  clearShell?: () => Promise<void>;
  /** For tests. Ends the session; `false` when it may still be open. */
  end?: () => Promise<boolean>;
  /** For tests. A full page load: it drops what the signed-in page had in memory. */
  navigate?: (path: string) => void;
};

const replace = (path: string) => window.location.replace(path);

/**
 * The second half of sign-out: stops the engine, deletes the whole local database (every Thrustq database on this
 * origin, queue included) and the app the shell worker kept (#457), tells the other tabs, revokes the session and opens sign-in. Unsent changes are gone, so
 * the caller has asked first (`prepareSignOut`).
 *
 * The data goes before the session: if the session can't be ended (offline), the person is still signed out of the
 * app as far as this browser shows, and the revoke is retried by the next session check (`retryPendingSignOut`).
 * Throws, having changed nothing about the session, when the local copy can't be deleted.
 */
export async function signOut(
  engine: Pick<Engine, 'close'> | null,
  {
    deleteAll = deleteAllLocalDatabases,
    clearShell = removeShell,
    end = endSession,
    navigate = replace,
  }: SignOutOptions = {},
): Promise<void> {
  // First: from here no sync provider opens a copy or syncs, whatever it was still waiting for.
  markSignOutPending();
  try {
    engine?.close();
    await deleteAll();
    // The cached shell goes with the local copy (#457). It holds no data, but it is this person's.
    await clearShell();
  } catch (error) {
    clearSignOutPending();
    throw error;
  }
  clearIdentityHints();
  clearCommentDrafts();
  forgetRecentSearches();
  forgetLegacyDashboards();
  clearRecentIssues();
  clearTrails();
  clearKeptForms();
  clearAppPages();
  forgetQuick();
  forgetPushOwner();
  // A count of discarded changes not yet shown is this person's: the next one in this tab is not told it.
  takeDiscarded();
  announceSignOut();
  if (await end()) clearSignOutPending();
  navigate(signInRoute);
}

/**
 * Ends the session an earlier sign-out couldn't (it was offline). Call it before asking who is signed in: the
 * answer is then a `401` and the person goes to sign-in. Does nothing, and costs no request, when none is pending.
 * Never throws.
 */
export async function retryPendingSignOut(end: () => Promise<boolean> = endSession): Promise<void> {
  if (!isSignOutPending()) return;
  if (await end()) clearSignOutPending();
}
