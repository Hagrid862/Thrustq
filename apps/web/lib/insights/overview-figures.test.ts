import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, parseFilters } from '../filters/model';
import { id, rows } from '../local-db/testing';
import { Query } from '../store';
import { KEYS, LOGIN, listRows, listStore, OPS_TASK } from '../store/list-fixture';
import { ANA, BEN } from '../store/sidebar-fixture';
import type { TableRows } from '../store/tables';
import { type Overview, selectOverview } from './overview-figures';

const TODAY = '2026-12-20';
const NOW = `${TODAY}T12:00:00.000Z`;

const changed = (n: number, issueId: string, date: string, from: string, to: string): SyncRow<'activity_event'> => ({
  ...rows.event(id(`e${n}`), issueId),
  kind: 'status_changed',
  data: { from, to },
  created_at: `${date}T09:00:00.000Z`,
});

function overview(overrides: TableRows = {}, userId = BEN, filters = EMPTY_FILTERS) {
  const result = selectOverview(new Query(listStore(overrides)), userId, filters, TODAY, NOW);
  return result as Extract<Overview, { kind: 'ready' }>;
}

/** Every issue of the fixture made on the same day, so the ages and the weeks are known. */
const made = (date: string, done: readonly string[] = []): TableRows => ({
  issue: listRows.issue.map((issue) => ({
    ...issue,
    created_at: `${date}T09:00:00.000Z`,
    ...(done.includes(issue.id) ? { status: 'done' as const } : {}),
  })),
});

describe('the overview of Insights', () => {
  it('counts the open work of the projects the person can see, by status', () => {
    const result = overview(made('2026-12-18'));
    expect(result.total).toBe(5);
    expect(result.open).toBe(5);
    expect(result.statuses.map((status) => [status.name, status.count])).toEqual([
      ['Backlog', 1],
      ['Todo', 3],
      ['In Progress', 1],
    ]);
    // The private project's issues are in the copy and in no number of Ben's.
    expect(overview(made('2026-12-18'), ANA).total).toBe(7);
    expect(overview(made('2026-12-18'), id('a9')).total).toBe(0);
  });

  it('puts what was made and finished into twelve weeks ending today, and compares them with the twelve before', () => {
    const result = overview({
      ...made('2026-12-01', [LOGIN, KEYS, OPS_TASK]),
      activity_event: [
        changed(1, LOGIN, '2026-12-02', 'todo', 'in_progress'),
        changed(2, LOGIN, '2026-12-05', 'in_progress', 'done'),
        // Finished in the twelve weeks before these.
        changed(3, KEYS, '2026-08-01', 'todo', 'done'),
      ],
    });
    expect(result.weeks).toHaveLength(12);
    expect(result.weeks.at(-1)?.to).toBe(TODAY);
    expect(result.weeks[0]?.from).toBe('2026-09-28');
    expect(result.created).toEqual({ now: 5, before: 0 });
    // Ops is private: its finished issue is not Ben's to count.
    expect(result.completed).toEqual({ now: 1, before: 1 });
    expect(result.cycle).toEqual({ now: 3, before: null });
    expect(result.weeks.filter((week) => week.completed > 0)).toEqual([
      { from: '2026-11-30', to: '2026-12-06', created: 5, completed: 1, cycle: 3 },
    ]);
  });

  it('sorts the open issues into ages, the oldest first', () => {
    const dates = ['2026-12-19', '2026-12-10', '2026-10-30', '2026-08-01', '2025-12-01'];
    let next = 0;
    const issue = listRows.issue.map((each) => ({
      ...each,
      created_at: `${dates[next++ % dates.length]}T09:00:00.000Z`,
    }));
    const result = overview({ issue }, ANA);
    expect(result.ages.map((age) => age.label)).toEqual(['< 1 wk', '1–4 wk', '1–3 mo', '3–6 mo', '6 mo +']);
    expect(result.ages.reduce((total, age) => total + age.issues.length, 0)).toBe(result.open);
    for (const age of result.ages) {
      expect(age.issues.map((each) => each.value)).toEqual(age.issues.map((each) => each.value).sort((a, b) => b - a));
    }
  });

  it('counts under the filters', () => {
    const filters = parseFilters(new URLSearchParams('status=todo'));
    const result = overview(made('2026-12-18'), BEN, filters);
    expect(result.total).toBe(3);
    expect(result.open).toBe(3);
  });
});
