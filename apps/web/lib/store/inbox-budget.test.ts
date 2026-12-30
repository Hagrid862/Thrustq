/**
 * The budget of the Inbox (#459): the selectors behind the Inbox page and the count in the sidebar read every
 * notification of the person (the in-app switch and visibility rules run at read time, `store/inbox.ts`), so their cost
 * grows with the notifications, and must grow no faster than that.
 *
 * As in `components/filters-budget.test.tsx`, a wall-clock limit on a shared CI runner is the wrong tool. The test
 * compares times only with a baseline measured in the same run: the same selector over 250 and over 8,000
 * notifications (32 times as many), each the fastest of several runs, alternated so a busy moment of the machine hits
 * both. Linear work is about 32 to 40 times as long; an accidental O(n^2) about 1,000 times. The limit is halfway
 * between on a log scale, as there. The 100 ms of success criterion 7 is for a real browser and is measured by
 * `perf/measure.ts` (docs/guides/performance.md, "The screens after the MVP"). The measured times are printed.
 */
import { describe, expect, it } from 'vitest';
import { ANA, BEN, inboxStore, KEYS, LOGIN, notification } from '../inbox/inbox-fixture';
import { id } from '../local-db/testing';
import { selectInboxIds, selectUnreadInboxCount } from './inbox';
import { Query } from './query';
import type { Store } from './store';

const NOW = '2027-01-01T00:00:00.000Z';
const SMALL = 250;
const LARGE = 8000;
const REPEATS = 15;
const LARGE_CALLS = 4;
const SMALL_CALLS = LARGE_CALLS * (LARGE / SMALL);
/** Over `LARGE` against `SMALL` notifications, per call. Linear is about 32 to 40, O(n^2) about 1,000. */
const MAX_GROWTH = 180;
/** Only a hang or a pathological slowdown reaches this, on any machine. */
const HANG_LIMIT_MS = 2_000;

/** Ben has `count` notifications, a third of them read, about the two issues of the fixture and the types of #434. */
function store(count: number): Store {
  const types = ['commented', 'assigned', 'status_changed'] as const;
  return inboxStore({
    notification: Array.from({ length: count }, (_, n) =>
      notification(id(`3${n.toString(16).padStart(6, '0')}`), n % 2 === 0 ? LOGIN : KEYS, {
        type: types[n % types.length] as (typeof types)[number],
        actor_id: ANA,
        user_id: BEN,
        created_at: new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString(),
        read_at: n % 3 === 0 ? new Date(Date.UTC(2026, 0, 1) + n * 60_000 + 1000).toISOString() : null,
      }),
    ),
  });
}

describe('the Inbox selectors', () => {
  function time(s: Store, calls: number): number {
    const start = performance.now();
    for (let call = 0; call < calls; call++) {
      const query = new Query(s);
      selectInboxIds(query, BEN, NOW);
      selectUnreadInboxCount(query, BEN, NOW);
    }
    return (performance.now() - start) / calls;
  }

  it('list and count 8,000 notifications in a time that grows linearly with them', () => {
    const small = store(SMALL);
    const large = store(LARGE);
    expect(selectInboxIds(new Query(large), BEN, NOW)).toHaveLength(LARGE);
    expect(selectUnreadInboxCount(new Query(large), BEN, NOW)).toBe(LARGE - Math.ceil(LARGE / 3));
    time(small, SMALL_CALLS);
    time(large, LARGE_CALLS);
    let fastestSmall = Number.POSITIVE_INFINITY;
    let fastestLarge = Number.POSITIVE_INFINITY;
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      fastestSmall = Math.min(fastestSmall, time(small, SMALL_CALLS));
      fastestLarge = Math.min(fastestLarge, time(large, LARGE_CALLS));
    }
    const growth = fastestLarge / fastestSmall;
    console.info(
      `selectInboxIds and selectUnreadInboxCount, per call (fastest of ${REPEATS}): ${SMALL} notifications ` +
        `${fastestSmall.toFixed(3)} ms, ${LARGE} notifications ${fastestLarge.toFixed(2)} ms, growth ${growth.toFixed(0)}x ` +
        `for ${LARGE / SMALL}x the notifications`,
    );
    expect(growth).toBeLessThan(MAX_GROWTH);
    expect(fastestLarge).toBeLessThan(HANG_LIMIT_MS);
  });
});
