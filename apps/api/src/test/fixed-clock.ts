import type { Clock } from '../common/clock.js';

/** A clock a test can pin to a day: `pin('2026-12-16')` makes `now()` that day at noon UTC; `pin(undefined)` unpins it. */
export interface PinnedClock extends Clock {
  pin(today: string | undefined): void;
}

export function createPinnedClock(): PinnedClock {
  let pinned: Date | undefined;
  return {
    now: () => pinned ?? new Date(),
    pin: (today) => {
      pinned = today === undefined ? undefined : new Date(`${today}T12:00:00.000Z`);
    },
  };
}
