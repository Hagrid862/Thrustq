// @vitest-environment jsdom
/**
 * The budget of #198: changing the filters of a project of 1,000 issues updates the list within `BUDGET` ms. The time
 * covers what a click in the filters panel causes: the selector over the 1,000 issues and the list's re-render. The
 * measured time is printed and goes in the PR. Each is held by the fastest of several runs and stretched on a busy
 * machine (see `../lib/testing/budget.ts`).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FILTERS, type IssueFilters, NO_ASSIGNEE } from '../lib/filters/model';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { slowdown, timeCalibration } from '../lib/testing/budget';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { ProjectIssueList } from './project-issue-list';
import { ProjectView } from './project-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const ISSUES = 1_000;
const RUNS = 5;
/** The end-to-end click is measured more often: the fastest of more runs is the least disturbed one. */
const PANEL_RUNS = 9;
/** A laptop needs about 5 to 15 ms; CI runners are slower. */
const BUDGET = 100;
const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
const LABELS = Array.from({ length: 8 }, (_, n) => id(`e${n + 10}`));
const at = '2026-12-08T09:00:00.000Z';

function store() {
  const issues = Array.from({ length: ISSUES }, (_, i) => ({
    ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
    status: STATUSES[i % STATUSES.length] as SyncRow<'issue'>['status'],
    priority: PRIORITIES[i % PRIORITIES.length] as SyncRow<'issue'>['priority'],
    assignee_id: i % 3 === 0 ? ANA : i % 3 === 1 ? BEN : null,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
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
      issue_label: links,
      label: LABELS.map((labelId, n) => ({
        id: labelId,
        workspace_id: id('1'),
        name: `Label ${n}`,
        color: 'red' as const,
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

describe('1,000 issues in a list', () => {
  afterEach(cleanup);

  it('update within the budget when the filters change', () => {
    const s = store();
    const steps: IssueFilters[] = [
      { ...EMPTY_FILTERS, status: ['todo', 'in_progress'] },
      { ...EMPTY_FILTERS, status: ['todo', 'in_progress'], priority: ['urgent', 'high'] },
      { ...EMPTY_FILTERS, status: ['todo', 'in_progress'], priority: ['urgent', 'high'], label: [LABELS[0] as string] },
      { ...EMPTY_FILTERS, assignee: [BEN, NO_ASSIGNEE], label: LABELS.slice(0, 3) },
      EMPTY_FILTERS,
    ];
    const times: number[] = [];
    const calibration: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      const view = render(list(s, EMPTY_FILTERS));
      let worst = 0;
      for (const filters of steps) {
        const start = performance.now();
        act(() => view.rerender(list(s, filters)));
        worst = Math.max(worst, performance.now() - start);
      }
      times.push(worst);
      cleanup();
    }
    const best = Math.min(...times);
    const factor = slowdown(calibration);
    console.info(
      `1,000 issues, filters changed in the list (slowest of ${steps.length} changes, best of ${RUNS} runs, ` +
        `machine slowdown ${factor.toFixed(1)}x): ${best.toFixed(1)} ms`,
    );
    expect(best).toBeLessThan(BUDGET * factor);
  }, 30_000);
});

describe('1,000 issues behind the filters panel', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/acme/project/WEB');
    window.localStorage.clear();
    setViewportWidth(1440);
  });
  afterEach(cleanup);

  it('update within the budget when a value is checked in the panel', () => {
    const s = store();
    const times: number[] = [];
    const calibration: number[] = [];
    for (let run = 0; run < PANEL_RUNS; run++) {
      calibration.push(timeCalibration());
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
      // A click in the panel to the list re-rendered: the address, the selector over 1,000 issues, the rows.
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
      times.push(worst);
      cleanup();
    }
    const best = Math.min(...times);
    const factor = slowdown(calibration);
    console.info(
      `1,000 issues, a value checked in the filters panel (slowest of 5 clicks, best of ${PANEL_RUNS} runs, ` +
        `machine slowdown ${factor.toFixed(1)}x): ${best.toFixed(1)} ms`,
    );
    // The click goes through the whole page in the full suite, where other workers compete for the machine after the
    // calibration ran; the stretch is at least 2x for that. The documented budget stays `BUDGET`.
    expect(best).toBeLessThan(BUDGET * Math.max(factor, 2));
  }, 30_000);
});
