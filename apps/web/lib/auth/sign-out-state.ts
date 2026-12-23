/**
 * What sign-out leaves in `localStorage` (F21): a mark that a sign-out is running or couldn't end the session yet,
 * and the signal other tabs listen for. Every access is guarded: with storage blocked the mark and the signal are
 * just not there.
 */

const PENDING_KEY = 'thrustq:sign-out-pending';
const SIGNAL_KEY = 'thrustq:signed-out';

/**
 * A sign-out has begun and its session is not revoked yet. While set, nothing opens a local copy or starts sync (the
 * copy is being deleted), and the next session check revokes the session first (`retryPendingSignOut`).
 */
export function markSignOutPending(): void {
  try {
    localStorage.setItem(PENDING_KEY, '1');
  } catch {
    // Storage blocked: the sign-out still runs, only its retry is lost.
  }
}

export function clearSignOutPending(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage blocked.
  }
}

export function isSignOutPending(): boolean {
  try {
    return localStorage.getItem(PENDING_KEY) !== null;
  } catch {
    return false;
  }
}

/** Tells the other tabs of this browser that the person signed out here. The tab itself gets no event. */
export function announceSignOut(): void {
  try {
    // A new value every time: a `storage` event fires only when the value changes.
    localStorage.setItem(SIGNAL_KEY, `${Date.now()}:${Math.random()}`);
  } catch {
    // Storage blocked: the other tabs find out with their next request (a `401`).
  }
}

/** Changes with every sign-out in this browser. */
export function signOutMark(): string | null {
  try {
    return localStorage.getItem(SIGNAL_KEY);
  } catch {
    return null;
  }
}

/** Calls `listener` when another tab signs out. Returns a function that stops it. */
export function onSignedOutElsewhere(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handle = (event: StorageEvent) => {
    if (event.key === SIGNAL_KEY && event.newValue !== null) listener();
  };
  window.addEventListener('storage', handle);
  return () => window.removeEventListener('storage', handle);
}
