import { describe, expect, it } from 'vitest';
import {
  type CycleBreakdownIssue,
  cycleBreakdown,
  cycleCounts,
  cyclePoints,
  cycleStanding,
  type HistoryIssue,
  namedSlices,
} from './cycle-progress.js';

const CYCLE = { id: 'c1', starts_on: '2026-12-07', ends_on: '2026-12-13' };
const at = (day: string) => `${day}T10:00:00.000Z`;

const history = (
  status: HistoryIssue['issue']['status'],
  cycleId: string | null,
  activity: HistoryIssue['activity'] = [],
): HistoryIssue => ({ issue: { status, cycle_id: cycleId, created_at: at('2026-12-01') }, activity });

const statuses = (issues: HistoryIssue[], today: string) =>
  cycleStanding(CYCLE, issues, today).map(({ status }) => status);

describe('cycleStanding', () => {
  it('reads a running cycle as it is now, without canceled, duplicate and triage issues', () => {
    const issues = [
      history('done', 'c1'),
      history('in_review', 'c1'),
      history('canceled', 'c1'),
      history('duplicate', 'c1'),
      history('triage', 'c1'),
      history('todo', 'c2'),
    ];
    expect(statuses(issues, '2026-12-09')).toEqual(['done', 'in_review']);
  });

  it('counts what an upcoming cycle holds now', () => {
    expect(statuses([history('todo', 'c1'), history('todo', null)], '2026-12-01')).toEqual(['todo']);
  });

  it('counts an issue that rolled over out of a finished cycle as it stood there', () => {
    const rolled = history('done', 'c2', [
      { kind: 'status_changed', data: { from: 'todo', to: 'in_progress' }, created_at: at('2026-12-08') },
      { kind: 'cycle_rollover', data: { from: 'c1', to: 'c2' }, created_at: at('2026-12-14') },
      { kind: 'status_changed', data: { from: 'in_progress', to: 'done' }, created_at: at('2026-12-16') },
    ]);
    expect(statuses([rolled], '2026-12-20')).toEqual(['in_progress']);
  });
});

describe('cycleCounts and cyclePoints', () => {
  it('adds up scope, started and completed, in issues and in points', () => {
    expect(cycleCounts(['todo', 'in_progress', 'in_review', 'done'])).toEqual({ scope: 4, started: 2, completed: 1 });
    expect(
      cyclePoints([
        { status: 'done', estimate: 3 },
        { status: 'in_progress', estimate: 5 },
        { status: 'todo', estimate: null },
      ]),
    ).toEqual({ scope: 8, started: 5, completed: 3 });
    expect(cyclePoints([{ status: 'todo', estimate: null }])).toBeNull();
  });
});

describe('cycleBreakdown', () => {
  const one = (over: Partial<CycleBreakdownIssue>): CycleBreakdownIssue => ({
    status: 'todo',
    assigneeId: null,
    priority: 'none',
    projectId: 'p1',
    labelIds: [],
    ...over,
  });

  it('splits by assignee, label, priority and project', () => {
    const found = cycleBreakdown([
      one({ status: 'done', assigneeId: 'ana', priority: 'low', labelIds: ['bug', 'web'] }),
      one({ status: 'in_progress', assigneeId: 'ana', priority: 'urgent', labelIds: ['bug'] }),
      one({ projectId: 'p2' }),
    ]);
    expect(found.assignees).toEqual([
      { key: 'ana', scope: 2, started: 1, completed: 1 },
      { key: null, scope: 1, started: 0, completed: 0 },
    ]);
    expect(found.labels.map(({ key, scope }) => [key, scope])).toEqual([
      ['bug', 2],
      ['web', 1],
      [null, 1],
    ]);
    expect(found.priorities.map(({ key }) => key)).toEqual(['urgent', 'low', 'none']);
    expect(found.projects.map(({ key, scope }) => [key, scope])).toEqual([
      ['p1', 2],
      ['p2', 1],
    ]);
  });

  it('orders named slices by size, then "none" last, then by name', () => {
    const slice = (key: string | null, scope: number) => ({ key, scope, started: 0, completed: 0 });
    const named = namedSlices([slice(null, 1), slice('b', 1), slice('a', 1), slice('z', 2)], (key) => key ?? 'None');
    expect(named.map(({ name }) => name)).toEqual(['z', 'a', 'b', 'None']);
  });
});
