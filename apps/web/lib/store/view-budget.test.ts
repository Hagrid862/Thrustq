/**
 * The budget of a bulk label change (#606): the store replays one mutation per issue, so the time must grow with the
 * number of issues and no faster. A read of every `issue_label` row per mutation grew with its square and froze the tab.
 *
 * As in `inbox-budget.test.ts`, the test compares only with a baseline measured in the same run: 250 and 4,000 issues
 * (16 times as many, each with a label already), each the fastest of several runs, alternated so a busy moment of the
 * machine hits both. Linear work is about 16 to 40 times as long; O(n^2) about 250 times. The measured times are
 * printed.
 */
import { optimisticMutators, type SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { ANA, id, rows, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from './store';
import type { OptimisticLayer } from './view';

const SMALL = 250;
const LARGE = 4000;
const REPEATS = 9;
const LARGE_CALLS = 1;
const SMALL_CALLS = LARGE_CALLS * (LARGE / SMALL);
const MAX_GROWTH = 80;
/** Only a hang or a pathological slowdown reaches this, on any machine. */
const HANG_LIMIT_MS = 2_000;

const rowId = (table: string, n: number) => id(`${table}${n.toString(16).padStart(6, '0')}`);
const HAD = id('f1');
const PICKED = id('f2');

function bulk(count: number) {
  const issues = Array.from({ length: count }, (_, n) => rows.issue(rowId('3', n), WEB, n + 1));
  const links: SyncRow<'issue_label'>[] = issues.map((issue, n) => ({
    ...rows.issueLabel(rowId('4', n), issue.id),
    label_id: HAD,
  }));
  const store = new Store();
  store.batch((tx) => tx.replaceConfirmed({ issue: issues, issue_label: links }));
  const layers = issues.map((issue, n): OptimisticLayer => {
    const context = { userId: ANA, workspaceId: WORKSPACE, mutationId: rowId('9', n), at: issue.created_at };
    const args = { issue_id: issue.id, label_id: PICKED };
    return {
      id: context.mutationId,
      apply: (view) => optimisticMutators['issue.add_label'](view, args, { ...context, result: null }),
    };
  });
  return { store, layers };
}

describe('a label on many issues', () => {
  /** Adds the label to every issue, as `mutateMany` does, and returns the time of that batch alone. */
  function time({ store, layers }: ReturnType<typeof bulk>, calls: number): number {
    let total = 0;
    for (let call = 0; call < calls; call++) {
      const start = performance.now();
      store.batch((tx) => tx.addLayers(layers));
      total += performance.now() - start;
      expect(store.rows('issue_label')).toHaveLength(2 * layers.length);
      store.batch((tx) => tx.removeLayers(store.layerIds));
    }
    return total / calls;
  }

  it('is added to 4,000 issues in a time that grows linearly with them', () => {
    const small = bulk(SMALL);
    const large = bulk(LARGE);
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
      `a label on many issues, per batch (fastest of ${REPEATS}): ${SMALL} issues ${fastestSmall.toFixed(2)} ms, ` +
        `${LARGE} issues ${fastestLarge.toFixed(1)} ms, growth ${growth.toFixed(0)}x for ${LARGE / SMALL}x the issues`,
    );
    expect(growth).toBeLessThan(MAX_GROWTH);
    expect(fastestLarge).toBeLessThan(HANG_LIMIT_MS);
  });
});
