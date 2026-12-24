import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { CURRENT, cyclePagesRows, cyclePagesStore, PAST, UPCOMING } from '../store/cycle-pages-fixture';
import { LOGIN, OPS_TASK } from '../store/list-fixture';
import { Query, selectCycleDays, selectTeamVelocity } from '../store/query';
import { ANA, BEN, TEAM } from '../store/sidebar-fixture';
import { capacityUsed, cycleDays, type HistoryIssue, velocityOf } from './history';

const CYCLE = { id: 'c1', starts_on: '2026-12-01', ends_on: '2026-12-05' };
const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;

type Entry = HistoryIssue['activity'][number];
const entry = (kind: string, from: string | null, to: string | null, day: number): Entry =>
  ({ kind, data: { from, to }, created_at: at(day) }) as Entry;

const issue = (
  now: { status?: SyncRow<'issue'>['status']; cycle_id?: string | null; created?: number },
  ...activity: Entry[]
): HistoryIssue => ({
  issue: {
    status: now.status ?? 'todo',
    cycle_id: now.cycle_id === undefined ? 'c1' : now.cycle_id,
    created_at: at(now.created ?? 1),
  },
  activity,
});

const counts = (issues: HistoryIssue[], today: string) =>
  cycleDays(CYCLE, issues, today).map(({ scope, started, completed }) => [scope, started, completed]);

describe('cycleDays', () => {
  it('has no days before the cycle starts and stops at its last day', () => {
    expect(cycleDays(CYCLE, [], '2026-11-30')).toEqual([]);
    expect(cycleDays(CYCLE, [], '2026-12-02').map((day) => day.date)).toEqual(['2026-12-01', '2026-12-02']);
    expect(cycleDays(CYCLE, [], '2027-01-01')).toHaveLength(5);
  });

  it('reads each day’s status back from the Activity', () => {
    const done = issue(
      { status: 'done' },
      entry('status_changed', 'todo', 'in_progress', 2),
      entry('status_changed', 'in_progress', 'done', 4),
    );
    expect(counts([done], '2026-12-05')).toEqual([
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 0],
      [1, 0, 1],
      [1, 0, 1],
    ]);
  });

  it('counts, on a finished cycle’s last day, what an issue still in it got done the day after', () => {
    // Ended early on 12-06: 12-05 became the last day, and the issue was finished before "End" was pressed.
    const stayed = issue({ status: 'done' }, entry('status_changed', 'todo', 'done', 6));
    const movedOn = issue(
      { status: 'done', cycle_id: 'c2' },
      entry('cycle_rollover', 'c1', 'c2', 6),
      entry('status_changed', 'todo', 'done', 6),
    );
    expect(counts([stayed, movedOn], '2026-12-06').at(-1)).toEqual([2, 0, 1]);
    // Two days after is not the cycle's work any more.
    const late = issue({ status: 'done' }, entry('status_changed', 'todo', 'done', 7));
    expect(counts([late], '2026-12-08').at(-1)).toEqual([1, 0, 0]);
  });

  it('reads the past days as the server last sent the issue, not as a queued change has it', () => {
    const queued = { ...issue({ status: 'done' }), confirmed: issue({ status: 'todo' }).issue };
    expect(counts([queued], '2026-12-03')).toEqual([
      [1, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
    ]);
  });

  it('adds an issue to the scope from the day it joined, and keeps a moved one until the day it left', () => {
    const joined = issue({}, entry('cycle_changed', null, 'c1', 3));
    const left = issue({ cycle_id: 'c2' }, entry('cycle_rollover', 'c1', 'c2', 4));
    const created = issue({ created: 5 });
    expect(counts([joined, left, created], '2026-12-05').map(([scope]) => scope)).toEqual([1, 1, 2, 1, 2]);
  });

  it('leaves canceled issues out', () => {
    const canceled = issue({ status: 'canceled' }, entry('status_changed', 'todo', 'canceled', 3));
    expect(counts([canceled], '2026-12-04').map(([scope]) => scope)).toEqual([1, 1, 0, 0]);
  });

  it('reads today from the issue as it is, before its entry is pulled', () => {
    expect(counts([issue({ status: 'done' })], '2026-12-01')).toEqual([[1, 0, 1]]);
    expect(counts([issue({ cycle_id: null }, entry('cycle_changed', null, 'c1', 1))], '2026-12-02')).toEqual([
      [1, 0, 0],
      [0, 0, 0],
    ]);
  });
});

describe('velocity and capacity', () => {
  it('is the rounded mean of the last three finished cycles, the latest first', () => {
    expect(velocityOf([])).toBeNull();
    expect(velocityOf([4])).toEqual({ issues: 4, cycles: 1 });
    expect(velocityOf([5, 3, 3, 100])).toEqual({ issues: 4, cycles: 3 });
  });

  it('has no share of a capacity of nothing', () => {
    expect(capacityUsed(3, null)).toBeNull();
    expect(capacityUsed(3, { issues: 0, cycles: 1 })).toBeNull();
    expect(capacityUsed(6, { issues: 5, cycles: 3 })).toBe(120);
  });
});

describe('from the local copy', () => {
  const today = '2026-12-16';
  const event = (n: number, issueId: string, from: string, to: string): SyncRow<'activity_event'> => ({
    ...rows.event(id(`e${n}`), issueId),
    kind: 'status_changed',
    data: { from, to },
    created_at: '2026-12-15T09:00:00.000Z',
  });
  const read = (viewerId: string, overrides = {}) =>
    selectCycleDays(new Query(cyclePagesStore(overrides)), CURRENT, viewerId, today);

  it('counts what the person can see, with the history of each issue', () => {
    const activity_event = [event(1, LOGIN, 'todo', 'in_progress')];
    expect(read(ANA, { activity_event }).map((day) => [day.scope, day.started, day.completed])).toEqual([
      [5, 0, 2],
      [5, 1, 2],
      [5, 1, 2],
    ]);
    // Ben can't see the private Ops, so its done issue is not in theirs.
    expect(read(BEN).at(-1)).toMatchObject({ scope: 4, completed: 1 });
  });

  it('counts an archived issue, as the progress does', () => {
    const issue = cyclePagesRows.issue.map((row) =>
      row.id === OPS_TASK ? { ...row, archived_at: '2026-12-15T09:00:00.000Z' } : row,
    );
    expect(read(ANA, { issue }).at(-1)).toMatchObject({ scope: 5, completed: 2 });
  });

  it('keeps an issue that has since left the cycle', () => {
    const issues = cyclePagesRows.issue.map((row) => (row.id === OPS_TASK ? { ...row, cycle_id: UPCOMING } : row));
    const activity_event = [
      {
        ...event(1, OPS_TASK, 'x', 'y'),
        kind: 'cycle_changed' as const,
        data: { from: CURRENT, to: UPCOMING },
      },
    ];
    expect(read(ANA, { issue: issues, activity_event }).map((day) => day.scope)).toEqual([5, 4, 4]);
  });

  it('has no velocity while Activity is still being read', () => {
    const store = cyclePagesStore();
    store.batch((tx) => tx.setPartial(true));
    expect(selectTeamVelocity(new Query(store), TEAM, BEN, today)).toBeNull();
  });

  it('takes the velocity from the finished cycles of the team', () => {
    const query = new Query(cyclePagesStore());
    expect(selectCycleDays(query, PAST, BEN, today).at(-1)).toMatchObject({ date: '2026-12-13', completed: 1 });
    expect(selectTeamVelocity(query, TEAM, BEN, today)).toEqual({ issues: 1, cycles: 1 });
  });
});
