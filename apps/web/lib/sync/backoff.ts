/**
 * Backoff for failed sync rounds (sync-protocol.md, Request errors): wait 1 s, then double each time up to 60 s, plus
 * up to 20 % random jitter. A successful round resets it. A `Retry-After` the server sent is a lower bound.
 */
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
export const BACKOFF_JITTER = 0.2;

/** The wait before retry number `attempt` (1 for the first), with `random()` in `[0, 1)`. */
export function backoffDelay(attempt: number, random: () => number = Math.random, retryAfterMs = 0): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 16));
  const base = Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
  const jittered = Math.round(base * (1 + BACKOFF_JITTER * Math.min(Math.max(random(), 0), 1)));
  return Math.max(jittered, retryAfterMs);
}
