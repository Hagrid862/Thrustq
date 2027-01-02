// @vitest-environment jsdom
/**
 * The budget of #198: changing the filters of a project of 1,000 issues updates the list quickly. The time covers what
 * a click in the filters panel causes: the selector over the 1,000 issues and the list's re-render.
 *
 * A wall-clock limit on a shared CI runner is the wrong tool (it failed one run in two, at 2 to 4 times the laptop's
 * time, and the machine's speed changes between the calibration and the click). So the test holds what doesn't depend
 * on the machine, and compares times only with a baseline measured in the same run:
 * - the work: how many rows the list puts in the DOM for 1,000 issues, which must stay a small window (virtualized);
 * - the growth: the same change over 250 and over 8,000 issues, in the same runs, one after the other, each the
 *   fastest of several. Most of the time is the fixed cost of rendering the window of rows, so linear work grows by
 *   little (measured 1.0 to 1.8 times for 32 times the issues) and an accidental O(n^2) in the filter by a lot (an
 *   injected loop over every pair of a group's issues gave 4.4 and 6.9 times). The limit is `MAX_GROWTH`;
 * - a very generous absolute limit (`HANG_LIMIT_MS`) that only a hang or a pathological slowdown reaches.
 * The tests that render the list many times have 120 s as a whole: about 20 s alone, and close to 60 s on a busy CI
 * runner. That time limit checks nothing; the growth and `HANG_LIMIT_MS` per change do.
 * The 100 ms of success criterion 7 is for a real browser, not jsdom: nothing here checks it. It is measured by
 * `perf/measure.ts` and recorded in docs/guides/performance.md (#220); until that is merged it is not checked anywhere.
 * - the selector alone: `selectIssueGroups` over 250 and over 8,000 issues without rendering, which a page's fixed
 *   cost cannot hide: linear work is about 32 to 40 times as long, O(n^2) about 1,000 times (`MAX_SELECTOR_GROWTH`, halfway on a log
 *   scale);
 * The measured times are printed.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FILTERS, filtersFromFields, type IssueFilters, NO_ASSIGNEE } from '../lib/filters/model';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { id, rows, TEAM, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { Query, selectIssueGroups } from '../lib/store/query';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { ProjectIssueList } from './project-issue-list';
import { ProjectView } from './project-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const ISSUES = 1_000;
const SMALL = 250;
const LARGE = 8000;
const RUNS = 7;
/** The end-to-end click is measured more often: the fastest of more runs is the least disturbed one. */
const PANEL_RUNS = 11;
/**
 * How many times longer the change over `LARGE` issues may take than over `SMALL` in the same run. Measured: 1.0 to 1.8
 * for linear work; an injected O(n^2) gave 4.4 and above.
 */
const MAX_GROWTH = 3.5;
/**
 * The selector alone, over `LARGE` against `SMALL` issues (32 times the data), per call: linear is about 32 to 40
 * measured, O(n^2) about 1,000 (701 measured with an injected loop). The limit is halfway between them on a log scale,
 * the square root of 32 times 1,024: noise has to move a timing by a factor of 4.5 to cross it either way.
 */
const MAX_SELECTOR_GROWTH = 180;
/** Only a hang or a pathological slowdown reaches this, on any machine. */
const HANG_LIMIT_MS = 2_000;
/** The rows of the list in the DOM for 1,000 issues: a window, not the thousand. Measured: about 40. */
const MAX_ROWS_IN_DOM = 150;
const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
const LABELS = Array.from({ length: 8 }, (_, n) => id(`e${n + 10}`));
const at = '2026-12-08T09:00:00.000Z';
/** Three cycles of the team, the first running on 2026-12-14 (UTC), as the date and cycle conditions of #433 read them. */
const CYCLES = [id('c1'), id('c2'), id('c3')];

function store(count = ISSUES) {
  const issues = Array.from({ length: count }, (_, i) => ({
    ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
    status: STATUSES[i % STATUSES.length] as SyncRow<'issue'>['status'],
    priority: PRIORITIES[i % PRIORITIES.length] as SyncRow<'issue'>['priority'],
    assignee_id: i % 3 === 0 ? ANA : i % 3 === 1 ? BEN : null,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    creator_id: i % 2 === 0 ? ANA : BEN,
    due_date: i % 4 === 0 ? null : `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
    cycle_id: i % 5 === 0 ? null : (CYCLES[i % CYCLES.length] as string),
  }));
  const links = issues.map((issue, i) => ({
    ...rows.issueLabel(id(`2${i.toString(16).padStart(6, '0')}`), issue.id),
    label_id: LABELS[i % LABELS.length] as string,
  }));
  const s = new Store();
  s.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: issues,
      cycle: CYCLES.map((cycleId, n) => ({ ...rows.cycle(cycleId, n + 1, TEAM), starts_on: `2026-12-${14 + n * 14}` })),
      issue_label: links,
      label: LABELS.map((labelId, n) => ({
        id: labelId,
        workspace_id: id('1'),
        name: `Label ${n}`,
        color: 'red' as const,
        description: '',
        parent_id: null,
        is_group: false,
        created_at: at,
        updated_at: at,
      })),
    });
    tx.setStatus('ready');
  });
  return s;
}

function list(s: Store, filters: IssueFilters) {
  return (
    <StoreProvider store={s}>
      <div style={{ overflow: 'auto', height: 400 }}>
        <ProjectIssueList projectId={WEB} workspace="acme" filters={filters} />
      </div>
    </StoreProvider>
  );
}

/** The slowest of `steps` changes to the filters of a list of `s`, in ms, and the rows it ended with in the DOM. */
function listChange(s: Store) {
  const steps: IssueFilters[] = [
    filtersFromFields({ status: ['todo', 'in_progress'] }),
    filtersFromFields({ status: ['todo', 'in_progress'], priority: ['urgent', 'high'] }),
    filtersFromFields({ status: ['todo', 'in_progress'], priority: ['urgent', 'high'], label: [LABELS[0] as string] }),
    filtersFromFields({ assignee: [BEN, NO_ASSIGNEE], label: LABELS.slice(0, 3) }),
    {
      version: 2,
      match: 'all',
      conditions: [
        { field: 'due_date', op: 'is_any_of', values: ['overdue'] },
        { field: 'cycle', op: 'is_any_of', values: ['current'] },
      ],
    },
    EMPTY_FILTERS,
  ];
  const view = render(list(s, EMPTY_FILTERS));
  const rowsInDom = document.querySelectorAll('[data-issue-id]').length;
  let worst = 0;
  for (const filters of steps) {
    const start = performance.now();
    act(() => view.rerender(list(s, filters)));
    worst = Math.max(worst, performance.now() - start);
  }
  cleanup();
  return { worst, rowsInDom };
}

/** Fastest of `runs` for each size, measured alternately so a busy moment of the machine hits both. */
function fastestPair(runs: number, measure: (s: Store) => number, small: Store, large: Store) {
  const times = { small: Number.POSITIVE_INFINITY, large: Number.POSITIVE_INFINITY };
  for (let run = 0; run < runs; run++) {
    times.small = Math.min(times.small, measure(small));
    times.large = Math.min(times.large, measure(large));
  }
  return times;
}

describe('a project list', () => {
  afterEach(cleanup);

  it('updates in a time that stays flat as the issues grow, and draws a window of rows', () => {
    const small = store(SMALL);
    const large = store(LARGE);
    // The list of 1,000 issues, as in the acceptance criterion: a window of rows, not a thousand.
    const rowsInDom = listChange(store(ISSUES)).rowsInDom;
    const times = fastestPair(RUNS, (s) => listChange(s).worst, small, large);
    const growth = times.large / times.small;
    console.info(
      `filters changed in the list (slowest of 5 changes, fastest of ${RUNS} runs): ${SMALL} issues ` +
        `${times.small.toFixed(1)} ms, ${LARGE} issues ${times.large.toFixed(1)} ms, growth ${growth.toFixed(1)}x, ` +
        `${rowsInDom} rows in the DOM`,
    );
    expect(rowsInDom).toBeGreaterThan(0);
    expect(rowsInDom).toBeLessThan(MAX_ROWS_IN_DOM);
    expect(growth).toBeLessThan(MAX_GROWTH);
    expect(times.large).toBeLessThan(HANG_LIMIT_MS);
  }, 120_000);
});

describe('the filter selector alone', () => {
  const filters: IssueFilters = filtersFromFields({ status: ['todo', 'in_progress'], priority: ['urgent', 'high'] });
  /** Calls per timing over `LARGE` issues; over `SMALL` as many more as it has fewer issues, so both run as long. */
  const LARGE_CALLS = 4;
  const SMALL_CALLS = LARGE_CALLS * (LARGE / SMALL);
  const REPEATS = 15;

  /** The time of one call, in ms, from a batch of `calls`. */
  function time(s: Store, calls: number): number {
    const query = new Query(s);
    const start = performance.now();
    for (let call = 0; call < calls; call++) selectIssueGroups(query, { projectId: WEB }, undefined, filters);
    return (performance.now() - start) / calls;
  }

  it('grows linearly with the issues', () => {
    const small = store(SMALL);
    const large = store(LARGE);
    // Warm up both (compiled code, caches), then alternate so a busy moment of the machine hits both sizes.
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
      `selectIssueGroups, filtered, no rendering, per call (fastest of ${REPEATS}): ${SMALL} issues ` +
        `${fastestSmall.toFixed(3)} ms, ${LARGE} issues ${fastestLarge.toFixed(2)} ms, growth ${growth.toFixed(0)}x ` +
        `for ${LARGE / SMALL}x the issues`,
    );
    expect(growth).toBeLessThan(MAX_SELECTOR_GROWTH);
    expect(fastestLarge).toBeLessThan(HANG_LIMIT_MS);
  });

  it('grows linearly with the issues for the date, creator and cycle conditions of #433 as well', () => {
    const many: IssueFilters = {
      version: 2,
      match: 'all',
      conditions: [
        { field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] },
        { field: 'created', op: 'is_none_of', values: ['last_7d'] },
        { field: 'updated', op: 'is_any_of', values: ['last_30d'] },
        { field: 'creator', op: 'is_any_of', values: [ANA, BEN] },
        { field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming'] },
      ],
    };
    const small = store(SMALL);
    const large = store(LARGE);
    const time = (s: Store, calls: number) => {
      const query = new Query(s);
      const start = performance.now();
      for (let call = 0; call < calls; call++) selectIssueGroups(query, { projectId: WEB }, undefined, many);
      return (performance.now() - start) / calls;
    };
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
      `selectIssueGroups, five new conditions, per call (fastest of ${REPEATS}): ${SMALL} issues ` +
        `${fastestSmall.toFixed(3)} ms, ${LARGE} issues ${fastestLarge.toFixed(2)} ms, growth ${growth.toFixed(0)}x ` +
        `for ${LARGE / SMALL}x the issues`,
    );
    expect(growth).toBeLessThan(MAX_SELECTOR_GROWTH);
    expect(fastestLarge).toBeLessThan(HANG_LIMIT_MS);
  });
});

describe('the filters panel', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/acme/project/WEB');
    window.localStorage.clear();
    resetCollapsedForTests();
    setViewportWidth(1440);
  });
  afterEach(cleanup);

  /** The slowest of 5 clicks on a value in the panel of a project of `s`, in ms. */
  function panelClick(s: Store): number {
    window.history.replaceState(null, '', '/acme/project/WEB');
    window.localStorage.clear();
    resetCollapsedForTests();
    render(
      <ListProviders store={s} userId={BEN} engine={fakeEngine(pulled)}>
        <ProjectView workspace="acme" prefix="WEB" />
      </ListProviders>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = within(screen.getByRole('complementary', { name: 'Filters' }));
    fireEvent.click(panel.getByRole('button', { name: 'Priority' }));
    // A click in the panel to the list re-rendered: the address, the selector over the issues, the rows.
    const clicks = [
      () => panel.getByRole('checkbox', { name: 'Todo' }),
      () => panel.getByRole('checkbox', { name: 'In Progress' }),
      () => panel.getByRole('checkbox', { name: 'Urgent' }),
      () => panel.getByRole('checkbox', { name: 'Label 0' }),
      () => panel.getByRole('checkbox', { name: 'Todo' }),
    ];
    let worst = 0;
    for (const box of clicks) {
      const target = box();
      const start = performance.now();
      act(() => fireEvent.click(target));
      worst = Math.max(worst, performance.now() - start);
    }
    cleanup();
    return worst;
  }

  it('updates in a time that stays flat as the issues grow when a value is checked', () => {
    const small = store(SMALL);
    const large = store(LARGE);
    const times = fastestPair(PANEL_RUNS, panelClick, small, large);
    const growth = times.large / times.small;
    console.info(
      `a value checked in the filters panel (slowest of 5 clicks, fastest of ${PANEL_RUNS} runs): ${SMALL} issues ` +
        `${times.small.toFixed(1)} ms, ${LARGE} issues ${times.large.toFixed(1)} ms, growth ${growth.toFixed(1)}x`,
    );
    expect(growth).toBeLessThan(MAX_GROWTH);
    expect(times.large).toBeLessThan(HANG_LIMIT_MS);
  }, 120_000);
});
