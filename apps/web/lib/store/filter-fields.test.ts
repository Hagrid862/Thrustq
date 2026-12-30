import type { IssueFilterCondition } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filterContext } from '../filters/clock';
import { EMPTY_FILTERS, filterCount, type IssueFilters } from '../filters/model';
import { CURRENT, cyclePagesRows, NOW, OLDER_TASK, PAST, UPCOMING } from './cycle-pages-fixture';
import { ANA_TASK, KEYS, LOGIN, LOOSE } from './list-fixture';
import { Query, selectIssueGroups, selectScopeMatchCount } from './query';
import { ANA, BEN } from './sidebar-fixture';
import { Store } from './store';

// #433: the due date, created, updated, creator and cycle conditions over the local copy, with the clock pinned to
// Monday 14 December 2026, noon UTC (the cycle pages' fixture). The edges of the time zones are in the shared
// predicate's tests; here the values are a few days from every edge, so the machine's own zone does not matter.

const TEAM_ANA = { teamId: cyclePagesRows.team[0]?.id as string, viewerId: ANA };

/** Four issues of the team with the dates the tests look at. */
const ROWS: Record<string, Partial<(typeof cyclePagesRows.issue)[number]>> = {
  [LOGIN]: {
    due_date: '2026-12-10',
    creator_id: BEN,
    created_at: '2026-12-14T08:00:00.000Z',
    updated_at: '2026-12-14T08:00:00.000Z',
  },
  [KEYS]: {
    due_date: '2026-12-17',
    creator_id: ANA,
    created_at: '2026-12-10T08:00:00.000Z',
    updated_at: '2026-12-14T02:00:00.000Z',
  },
  [ANA_TASK]: {
    due_date: '2026-12-23',
    creator_id: ANA,
    created_at: '2026-11-25T08:00:00.000Z',
    updated_at: '2026-12-05T08:00:00.000Z',
  },
  [LOOSE]: {
    due_date: null,
    creator_id: BEN,
    created_at: '2026-09-01T08:00:00.000Z',
    updated_at: '2026-09-01T08:00:00.000Z',
  },
};
const WATCHED = Object.keys(ROWS);

function store(): Store {
  const s = new Store();
  s.batch((tx) => {
    tx.replaceConfirmed({
      ...cyclePagesRows,
      issue: cyclePagesRows.issue.map((issue) => ({ ...issue, ...ROWS[issue.id] })),
    });
    tx.setStatus('ready');
  });
  return s;
}

const filter = (match: 'all' | 'any', ...conditions: IssueFilterCondition[]): IssueFilters => ({
  version: 2,
  match,
  conditions,
});

/** The watched issues the filter keeps, and every issue it keeps, for the team's list as Ana sees it. */
function kept(filters: IssueFilters, s: Store = copy) {
  const all = new Set(selectIssueGroups(new Query(s), TEAM_ANA, undefined, filters).flatMap((group) => group.issueIds));
  return { watched: WATCHED.filter((id) => all.has(id)).sort(), all };
}
let copy: Store;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  copy = store();
});
afterEach(() => vi.useRealTimers());

describe('due date', () => {
  it('overdue is before today, due this week is Monday to Sunday of this week, no due date is is_empty', () => {
    expect(kept(filter('all', { field: 'due_date', op: 'is_any_of', values: ['overdue'] })).watched).toEqual([LOGIN]);
    expect(kept(filter('all', { field: 'due_date', op: 'is_any_of', values: ['due_this_week'] })).watched).toEqual([
      KEYS,
    ]);
    expect(kept(filter('all', { field: 'due_date', op: 'is_empty' })).watched).toEqual([LOOSE]);
    expect(
      kept(filter('all', { field: 'due_date', op: 'is_none_of', values: ['overdue', 'due_this_week'] })).watched.sort(),
    ).toEqual([ANA_TASK, LOOSE].sort());
  });
});

describe('created and updated', () => {
  it('count back from now: the last 24 hours, 7 days and 30 days', () => {
    expect(kept(filter('all', { field: 'created', op: 'is_any_of', values: ['last_24h'] })).watched).toEqual([LOGIN]);
    expect(kept(filter('all', { field: 'created', op: 'is_any_of', values: ['last_7d'] })).watched.sort()).toEqual(
      [KEYS, LOGIN].sort(),
    );
    expect(kept(filter('all', { field: 'created', op: 'is_any_of', values: ['last_30d'] })).watched.sort()).toEqual(
      [ANA_TASK, KEYS, LOGIN].sort(),
    );
    expect(kept(filter('all', { field: 'created', op: 'is_none_of', values: ['last_30d'] })).watched).toEqual([LOOSE]);
    expect(kept(filter('all', { field: 'updated', op: 'is_any_of', values: ['last_24h'] })).watched.sort()).toEqual(
      [KEYS, LOGIN].sort(),
    );
    expect(kept(filter('all', { field: 'updated', op: 'is_any_of', values: ['last_7d'] })).watched.sort()).toEqual(
      [KEYS, LOGIN].sort(),
    );
  });

  it('follow the clock: the same filter a day later keeps fewer issues', () => {
    const recent = filter('all', { field: 'created', op: 'is_any_of', values: ['last_24h'] });
    expect(kept(recent).watched).toEqual([LOGIN]);
    vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'));
    expect(kept(recent).watched).toEqual([]);
  });
});

describe('creator', () => {
  it('is the person who made the issue', () => {
    expect(kept(filter('all', { field: 'creator', op: 'is_any_of', values: [BEN] })).watched.sort()).toEqual(
      [LOGIN, LOOSE].sort(),
    );
    expect(kept(filter('all', { field: 'creator', op: 'is_none_of', values: [BEN] })).watched.sort()).toEqual(
      [ANA_TASK, KEYS].sort(),
    );
  });
});

describe('cycle', () => {
  it('current is the running cycle today (UTC), upcoming one that has not started, or a cycle by id', () => {
    const current = kept(filter('all', { field: 'cycle', op: 'is_any_of', values: ['current'] })).all;
    expect([...current].sort()).toEqual(expect.arrayContaining([LOGIN, KEYS, ANA_TASK, LOOSE]));
    expect(current.has(OLDER_TASK)).toBe(false);
    expect(kept(filter('all', { field: 'cycle', op: 'is_any_of', values: ['upcoming'] })).all.size).toBe(0);
    expect([...kept(filter('all', { field: 'cycle', op: 'is_any_of', values: [PAST] })).all]).toEqual([OLDER_TASK]);
    expect(kept(filter('all', { field: 'cycle', op: 'is_any_of', values: [UPCOMING, PAST] })).all.has(OLDER_TASK)).toBe(
      true,
    );
    const none = kept(filter('all', { field: 'cycle', op: 'is_empty' })).all;
    expect(none.has(LOGIN)).toBe(false);
    expect(none.has(OLDER_TASK)).toBe(false);
  });

  it('upcoming and current move with the day: the cycle that starts tomorrow is upcoming today and current then', () => {
    const upcoming = filter('all', { field: 'cycle', op: 'is_any_of', values: ['upcoming'] });
    expect(kept(upcoming).all.size).toBe(0);
    // Cycle 3 starts on 28 December. The cycle's own dates are the ones that count, in UTC.
    const moved = new Store();
    moved.batch((tx) => {
      tx.replaceConfirmed({
        ...cyclePagesRows,
        issue: cyclePagesRows.issue.map((issue) => (issue.id === LOOSE ? { ...issue, cycle_id: UPCOMING } : issue)),
      });
      tx.setStatus('ready');
    });
    expect([...kept(upcoming, moved).all]).toEqual([LOOSE]);
    vi.setSystemTime(new Date('2026-12-28T00:00:00.000Z'));
    expect(kept(upcoming, moved).all.size).toBe(0);
    expect(kept(filter('all', { field: 'cycle', op: 'is_any_of', values: ['current'] }), moved).all.has(LOOSE)).toBe(
      true,
    );
  });

  it('reads a cycle row of the copy, so a cycle that changes is selected again', () => {
    const query = new Query(copy);
    const context = filterContext(query);
    expect(context.cycleOf(CURRENT)).toEqual({ starts_on: '2026-12-14', ends_on: '2026-12-27' });
    expect(context.cycleOf('gone')).toBeUndefined();
  });
});

describe('the match count and the number on the toggle', () => {
  it('counts the issues that pass, and a date condition counts one value like any other', () => {
    const overdue = filter('all', { field: 'due_date', op: 'is_any_of', values: ['overdue'] });
    expect(selectScopeMatchCount(new Query(copy), TEAM_ANA, overdue)).toBe(1);
    expect(selectScopeMatchCount(new Query(copy), TEAM_ANA, EMPTY_FILTERS)).toBeGreaterThan(1);
    expect(filterCount(overdue)).toBe(1);
    expect(filterCount(filter('all', { field: 'due_date', op: 'is_empty' }, { field: 'cycle', op: 'is_empty' }))).toBe(
      2,
    );
  });
});

describe('the subscriber', () => {
  it('is the person whose copy the store holds (#775)', () => {
    const subscribed = filter('all', { field: 'subscriber', op: 'is_any_of', values: ['me'] });
    const count = () => selectScopeMatchCount(new Query(copy), TEAM_ANA, subscribed);
    // No one until the copy says whose it is.
    expect(count()).toBe(0);
    copy.viewerId = ANA;
    const mine = count();
    expect(mine).toBeGreaterThan(0);
    copy.viewerId = 'nobody';
    expect(count()).toBeLessThan(mine);
  });
});
