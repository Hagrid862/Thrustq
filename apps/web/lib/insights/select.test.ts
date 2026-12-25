import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, parseFilters } from '../filters/model';
import { id, rows, WEB } from '../local-db/testing';
import { Query } from '../store';
import { APP_TASK, KEYS, LOGIN, listRows, listStore, OPS_TASK } from '../store/list-fixture';
import { ANA, BEN, SECURITY } from '../store/sidebar-fixture';
import type { TableRows } from '../store/tables';
import { parseInsight } from './model';
import {
  type BarsResult,
  formatDays,
  type InsightResult,
  SCATTER_MAX,
  type ScatterResult,
  selectInsight,
} from './select';

const TODAY = '2026-12-20';

const changed = (n: number, issueId: string, date: string, from: string, to: string): SyncRow<'activity_event'> => ({
  ...rows.event(id(`e${n}`), issueId),
  kind: 'status_changed',
  data: { from, to },
  created_at: `${date}T09:00:00.000Z`,
});

function chart(search: string, userId = BEN, overrides: TableRows = {}, filters = EMPTY_FILTERS): InsightResult {
  const store = listStore(overrides);
  return selectInsight(new Query(store), userId, parseInsight(new URLSearchParams(search)), filters, TODAY);
}
const bars = (...args: Parameters<typeof chart>) => chart(...args) as BarsResult;
const values = (result: BarsResult) => result.rows.map((row) => [row.name, row.value]);

/** The fixture's issues, the two Ben can't see finished too. */
const finished: TableRows = {
  team: listRows.team.map((team) => ({ ...team, estimate_scale: 'fibonacci' as const })),
  issue: listRows.issue.map((issue) =>
    [LOGIN, KEYS, OPS_TASK, APP_TASK].includes(issue.id)
      ? { ...issue, status: 'done' as const, created_at: '2026-12-01T09:00:00.000Z', estimate: 3 }
      : issue,
  ),
  activity_event: [
    changed(1, LOGIN, '2026-12-03', 'todo', 'in_progress'),
    changed(2, LOGIN, '2026-12-05', 'in_progress', 'done'),
    changed(3, KEYS, '2026-12-15', 'todo', 'done'),
    changed(4, OPS_TASK, '2026-12-15', 'todo', 'done'),
    changed(5, APP_TASK, '2026-12-15', 'todo', 'done'),
  ],
};

describe('a chart from the local copy', () => {
  it('counts only the issues the person can see', () => {
    // Ben is not in the private Ops, nor in the Apps team: their issues are in the copy and in no number.
    const ben = bars('slice=project');
    expect(ben.issues).toBe(5);
    expect(ben.rows.map((row) => row.name)).not.toContain('Ops');
    expect(ben.rows.map((row) => row.name)).not.toContain('Mobile');
    expect(bars('slice=project', ANA).issues).toBe(7);
    // Someone who is not a member at all sees nothing.
    expect(bars('', id('a9')).issues).toBe(0);
  });

  it('keeps the other people’s hidden work out of the time measures as well', () => {
    expect(bars('measure=throughput', BEN, finished).issues).toBe(2);
    expect(bars('measure=lead_time&slice=assignee', BEN, finished).rows.map((row) => row.name)).toEqual(['Ben']);
    const burnup = chart('measure=burnup', BEN, finished);
    expect(burnup.kind === 'burnup' && burnup.days.at(-1)?.scope).toBe(5);
  });

  it('slices and segments, the statuses in workflow order and "none" last', () => {
    const result = bars('slice=assignee&segment=status');
    expect(values(result)).toEqual([
      ['Ben', 3],
      ['Ana', 1],
      ['Unassigned', 1],
    ]);
    expect(result.series.map((series) => [series.name, series.color])).toEqual([
      ['Backlog', 'bg-status-backlog'],
      ['Todo', 'bg-status-todo'],
      ['In Progress', 'bg-status-in-progress'],
    ]);
    expect(result.rows[0]?.cells.map((cell) => [cell.name, cell.value])).toEqual([
      ['Todo', 2],
      ['In Progress', 1],
    ]);
  });

  it('names a Triage project by its team', () => {
    expect(bars('slice=project').rows.map((row) => row.name)).toContain('Web · Triage');
  });

  it('counts an issue once in the total and under each of its labels, folding many segments into Other', () => {
    const labels = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, n) => ({
      id: id(`f${n}`),
      workspace_id: id('1'),
      name,
      color: 'red' as const,
      description: '',
      parent_id: null,
      is_group: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    }));
    const overrides = {
      label: labels,
      issue_label: labels.map((label, n) => ({ ...rows.issueLabel(id(`fa${n}`), LOGIN), label_id: label.id })),
    };
    const byLabel = bars('slice=label', BEN, overrides);
    expect(byLabel.issues).toBe(5);
    expect(byLabel.rows.at(-1)).toMatchObject({ name: 'No label', value: 4 });
    expect(byLabel.notes).toContain('An issue with several labels counts under each.');

    const segmented = bars('slice=project&segment=label', BEN, overrides);
    expect(segmented.series.map((series) => series.name)).toEqual(['a', 'b', 'c', 'd', 'No label', 'Other']);
    expect(segmented.series.at(-1)?.keys).toHaveLength(2);
  });

  const sized = (scale: 'none' | 'tshirt' | 'fibonacci'): TableRows => ({
    ...finished,
    team: listRows.team.map((team) => ({ ...team, estimate_scale: scale })),
  });

  it('leaves out the estimates of a team that has them off', () => {
    const result = bars('measure=points&slice=status', BEN, sized('none'));
    expect(result.total).toBe(0);
    expect(result.notes).toContain('5 issues without an estimate left out.');
    expect(values(bars('slice=estimate', BEN, sized('none')))).toEqual([['No estimate', 5]]);
  });

  it('names an estimate as its team reads it', () => {
    expect(values(bars('slice=estimate', BEN, sized('tshirt')))).toEqual([
      ['M', 2],
      ['No estimate', 3],
    ]);
    expect(values(bars('slice=estimate', BEN, sized('fibonacci')))[0]).toEqual(['3 points', 2]);
  });

  it('draws whole months of throughput, and averages the finished ones without the current one', () => {
    // 2025-12-05 is before the last 365 days of 2026-12-20, and in the month the first of them is in.
    const result = bars('measure=throughput&range=12m', BEN, {
      ...finished,
      activity_event: [changed(1, LOGIN, '2025-12-05', 'todo', 'done'), changed(3, KEYS, '2026-12-15', 'todo', 'done')],
    });
    expect(result.rows.map((row) => row.issues)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(result.notes).toEqual([
      '0.1 issues a month on average over the 12 months before this one.',
      'The current month isn’t over yet.',
    ]);
  });

  it('sums points and says how many have none', () => {
    const result = bars('measure=points&slice=status', BEN, finished);
    expect(result.total).toBe(6);
    expect(result.notes).toEqual(['3 issues without an estimate left out.']);
  });

  it('takes the median of cycle and lead time, and leaves out what never started', () => {
    const cycle = bars('measure=cycle_time&slice=project', BEN, finished);
    expect(values(cycle)).toEqual([['Web · Triage', 2]]);
    expect(cycle.notes).toEqual(['1 finished issue was never started and left out.']);
    const lead = bars('measure=lead_time&slice=team', BEN, finished);
    expect(lead.stats).toEqual({ issues: 2, median: 9, average: 9, p75: 11.5 });
  });

  it('lists every week of the throughput, segmented', () => {
    const result = bars('measure=throughput&range=4w&segment=project', BEN, finished);
    expect(result.kind).toBe('columns');
    expect(values(result)).toEqual([
      ['Nov 23', 0],
      ['Nov 30', 1],
      ['Dec 7', 0],
      ['Dec 14', 1],
    ]);
    expect(result.series.map((series) => series.name)).toEqual(['Security', 'Web · Triage']);
    expect(bars('measure=throughput&range=all', BEN, finished).rows.map((row) => row.name)).toEqual(['Dec 2026']);
  });

  it('counts by the day the issue was made within a range', () => {
    expect(bars('range=4w', BEN, finished).issues).toBe(5);
    const old = { issue: listRows.issue.map((issue) => ({ ...issue, created_at: '2026-01-01T00:00:00.000Z' })) };
    expect(bars('range=4w', BEN, old).issues).toBe(0);
  });

  it('applies the filters of the page', () => {
    const filters = parseFilters(new URLSearchParams(`project=${SECURITY}`));
    expect(bars('', BEN, {}, filters).issues).toBe(1);
    expect(bars('', BEN, {}, parseFilters(new URLSearchParams(`project=${WEB}`))).issues).toBe(2);
  });

  it('writes a duration as short as it reads', () => {
    expect([0, 0.01, 0.5, 1, 3.46, 12.6].map(formatDays)).toEqual([
      '0 min',
      '14 min',
      '12 h',
      '1 day',
      '3.5 days',
      '13 days',
    ]);
  });
});

describe('issue age, time in status and the scatter plot', () => {
  const NOW = '2026-12-20T09:00:00.000Z';
  const at = (search: string, overrides: TableRows = finished) =>
    selectInsight(
      new Query(listStore(overrides)),
      BEN,
      parseInsight(new URLSearchParams(search)),
      EMPTY_FILTERS,
      TODAY,
      NOW,
    );

  it('ages the open issues only, leaving out the archived ones', () => {
    // Of the five Ben sees, LOGIN and KEYS are done.
    const open = at('measure=age') as BarsResult;
    expect(open.unit).toBe('days');
    expect(open.issues).toBe(3);
    const archived = {
      ...finished,
      issue: [...(finished.issue as SyncRow<'issue'>[])].map((issue) =>
        issue.status === 'done' ? issue : { ...issue, archived_at: '2026-12-19T00:00:00.000Z' },
      ),
    };
    expect((at('measure=age', archived) as BarsResult).issues).toBe(0);
  });

  it('adds up the time in one status, over the issues that were ever in it', () => {
    const progress = at('measure=status_time&slice=project') as BarsResult;
    // LOGIN was In Progress for two days, and is the only one that ever was.
    expect(progress.records.map((record) => record.id)).toContain(LOGIN);
    expect(progress.records.find((record) => record.id === LOGIN)).toMatchObject({ value: 2, date: '2026-12-05' });
    expect(progress.issues).toBe(1);
    // A stay that ended before the range is not in it.
    const old = {
      ...finished,
      activity_event: [
        changed(1, LOGIN, '2026-01-03', 'todo', 'in_progress'),
        changed(2, LOGIN, '2026-01-05', 'in_progress', 'done'),
      ],
    };
    expect((at('measure=status_time&range=4w', old) as BarsResult).records.map((record) => record.id)).not.toContain(
      LOGIN,
    );
  });

  it('draws a dot per issue, oldest first, coloured by the segment', () => {
    const plot = at('measure=lead_time&chart=scatter&segment=priority') as ScatterResult;
    expect(plot.kind).toBe('scatter');
    expect(plot.points.map((point) => point.date)).toEqual(['2026-12-05', '2026-12-15']);
    expect(plot.points.every((point) => point.segment !== null && point.color.startsWith('bg-'))).toBe(true);
    expect(plot.stats.issues).toBe(2);
    // The axis starts with the range, not with the first dot.
    expect([plot.from, plot.to]).toEqual(['2026-09-28', TODAY]);
  });

  it('draws the oldest open issues of too many, and otherwise the latest', () => {
    const [first] = (finished.issue as SyncRow<'issue'>[]).filter((issue) => issue.id === LOGIN);
    const many = {
      ...finished,
      issue: Array.from({ length: SCATTER_MAX + 1 }, (_, n) => ({
        ...(first as SyncRow<'issue'>),
        id: id(`m${n}`),
        status: 'todo' as const,
        created_at: new Date(Date.parse('2026-01-01T00:00:00.000Z') + n * 60_000).toISOString(),
      })),
    };
    const age = at('measure=age&chart=scatter', many) as ScatterResult;
    expect([age.points.length, age.drawn.length, age.kept]).toEqual([SCATTER_MAX + 1, SCATTER_MAX, 'oldest']);
    expect(age.drawn[0]?.id).toBe(id('m0'));
    expect((at('measure=lead_time&chart=scatter') as ScatterResult).kept).toBe('latest');
  });

  it('keeps what is behind each bar', () => {
    const ben = at('slice=assignee') as BarsResult;
    expect(ben.records).toHaveLength(ben.issues);
    expect(ben.records.find((record) => record.id === LOGIN)?.slices).toEqual([BEN]);
  });
});
