// The retry schedule of a delivery (#443, P13): 8 attempts over about 24 hours. Fixed, so the guide can print it, and
// without jitter, so a test with a fixed clock knows the exact time of each attempt.

/** Attempts of one event, the first included. An event that fails all of them is given up. */
export const WEBHOOK_MAX_ATTEMPTS = 8;

/** How long after a failed attempt the next one is due, by the number of the attempt that failed (1 to 7). */
export const WEBHOOK_RETRY_DELAYS_SECONDS = [60, 5 * 60, 30 * 60, 2 * 3600, 5 * 3600, 8 * 3600, 8 * 3600] as const;

/** Events in a row that fail every attempt before the webhook is turned off (P13). */
export const WEBHOOK_FAILURE_LIMIT = 20;

/** A `429` does not use up an attempt until the receiver has answered nothing else for this long (#584). */
export const WEBHOOK_RATE_LIMIT_PATIENCE_SECONDS = 24 * 3600;
/** The shortest and the longest wait after a `429`, whatever its `Retry-After` says. */
export const WEBHOOK_HOLD_MIN_SECONDS = 1;
export const WEBHOOK_HOLD_MAX_SECONDS = 3600;
/** The shortest wait after a `429` without a `Retry-After`. */
export const WEBHOOK_HOLD_DEFAULT_SECONDS = 30;

/**
 * How long a webhook is left alone after a `429`: what `Retry-After` says, within the limits. Without it, as long as the
 * receiver has been limiting already (so the wait doubles), from 30 seconds to an hour.
 */
export function holdSeconds(retryAfter: number | undefined, limitedForSeconds: number): number {
  const [wanted, least] =
    retryAfter === undefined
      ? [limitedForSeconds, WEBHOOK_HOLD_DEFAULT_SECONDS]
      : [retryAfter, WEBHOOK_HOLD_MIN_SECONDS];
  return Math.min(Math.max(wanted, least), WEBHOOK_HOLD_MAX_SECONDS);
}

/** The time of the next attempt after attempt `attempt` failed at `failedAt`, or null when that was the last one. */
export function nextAttemptAt(attempt: number, failedAt: Date): Date | null {
  const delay = WEBHOOK_RETRY_DELAYS_SECONDS[attempt - 1];
  if (attempt < 1 || delay === undefined || attempt >= WEBHOOK_MAX_ATTEMPTS) return null;
  return new Date(failedAt.getTime() + delay * 1000);
}
