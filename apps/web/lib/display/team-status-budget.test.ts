/**
 * The cost of a second status in a category (#773). With one, grouping the list or the board reads no issue; with two,
 * it asks which status each issue of the category is in. The test measures that on 1,000 and 10,000 issues (the fastest
 * of several runs, alternated so a busy moment of the machine hits both) and fails when the time grows faster than the
 * issues do. The times, with one status per category beside them, are printed.
 */
import { DEFAULT_DISPLAY_OPTIONS, type IssueStatus, issueStatusSchema, type SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, TEAM, WEB } from '../local-db/testing';
import { statusIdOf, teamStatus } from '../status/testing';
import { issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { Store } from '../store/store';
import { selectDisplayGroups } from './groups';
import type { DisplayLayout } from './options';

const SMALL = 1_000;
const LARGE = 10_000;
const REPEATS = 15;
/** Ten times the issues: linear work is 10 to 25 times as long, quadratic work about 100 times. */
const MAX_GROWTH = 45;
/** Only a hang or a pathological slowdown reaches this, on any machine. */
const HANG_LIMIT_MS = 500;

const secondIdOf = (category: IssueStatus) => id(`6${issueStatusSchema.options.indexOf(category)}`);
const single = issueStatusSchema.options.map((category) => teamStatus(statusIdOf(category), category));
const double = [
  ...single,
  ...issueStatusSchema.options.map((category) =>
    teamStatus(secondIdOf(category), category, { name: `Second ${category}`, position: 1 }),
  ),
];

/** Issues spread evenly over the categories, every other one of a category in its second status. */
function makeStore(count: number, statuses: SyncRow<'team_status'>[]) {
  const issues: SyncRow<'issue'>[] = Array.from({ length: count }, (_, n) => {
    const category = issueStatusSchema.options[n % issueStatusSchema.options.length] as IssueStatus;
    return {
      ...rows.issue(id(`7${n.toString(16).padStart(6, '0')}`), WEB, n + 1),
      status: category,
      status_id: n % 16 < 8 ? statusIdOf(category) : secondIdOf(category),
    };
  });
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues, team_status: statuses });
    tx.setStatus('ready');
  });
  return store;
}

const stores = {
  one: makeStore(LARGE, single),
  small: makeStore(SMALL, double),
  large: makeStore(LARGE, double),
};

function group(store: Store, layout: DisplayLayout) {
  return selectDisplayGroups(new Query(store), {
    scope: { teamId: TEAM },
    options: DEFAULT_DISPLAY_OPTIONS,
    layout,
    userId: id('2'),
    filtered: false,
  });
}

function time(store: Store, layout: DisplayLayout): number {
  const start = performance.now();
  group(store, layout);
  return performance.now() - start;
}

describe('a team with two statuses in every category', () => {
  it.each(['list', 'board'] as const)('groups its %s in a time that grows linearly with the issues', (layout) => {
    const one = group(stores.one, layout);
    const two = group(stores.large, layout);
    expect(two.length).toBeGreaterThan(one.length);
    expect(two.flatMap((g) => g.issueIds)).toHaveLength(one.flatMap((g) => g.issueIds).length);

    const fastest = { one: Number.POSITIVE_INFINITY, small: Number.POSITIVE_INFINITY, large: Number.POSITIVE_INFINITY };
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      for (const size of ['one', 'small', 'large'] as const) {
        fastest[size] = Math.min(fastest[size], time(stores[size], layout));
      }
    }
    console.info(
      `${layout} (fastest of ${REPEATS}): two statuses per category, ${SMALL} issues ${fastest.small.toFixed(2)} ms, ` +
        `${LARGE} issues ${fastest.large.toFixed(2)} ms; one status, ${LARGE} issues ${fastest.one.toFixed(2)} ms`,
    );
    expect(fastest.large).toBeLessThan(fastest.small * MAX_GROWTH);
    expect(fastest.large).toBeLessThan(HANG_LIMIT_MS);
  });
});
