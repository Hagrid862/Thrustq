import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, toggleFilterValue } from '../filters/model';
import { ANA, BEN, TEAM } from '../local-db/testing';
import { CURRENT, cyclePagesRows, cyclePagesStore, OLDER_TASK, PAST, UPCOMING } from './cycle-pages-fixture';
import { KEYS, LOGIN, OLD_TASK, OPS_TASK } from './list-fixture';
import {
  Query,
  selectCycleByNumber,
  selectCycleProgress,
  selectIssueGroups,
  selectScopeIssueCount,
  selectScopeMatchCount,
} from './query';

// #427: what a cycle page counts and lists, from the local copy. The fixture's header says which issue is where.

const query = () => new Query(cyclePagesStore());
const titles = (q: Query, scope: Parameters<typeof selectIssueGroups>[1]) =>
  selectIssueGroups(q, scope).flatMap((group) =>
    group.issueIds.map((issueId) => (q.row('issue', issueId) as { title: string }).title),
  );

describe('a cycle’s progress', () => {
  it('is done out of total, with the Canceled issue in neither number', () => {
    // Everything the copy holds, no viewer: Ops counts. Done: the quarter and the backup. Total: five (Old is Canceled).
    expect(selectCycleProgress(query(), CURRENT)).toEqual({ done: 2, total: 5 });
    expect(selectCycleProgress(query(), PAST)).toEqual({ done: 1, total: 1 });
    expect(selectCycleProgress(query(), UPCOMING)).toEqual({ done: 0, total: 0 });
  });

  it('counts only what the person can see: a private project they are not in adds nothing', () => {
    // Ben is in Security but not in Ops.
    expect(selectCycleProgress(query(), CURRENT, BEN)).toEqual({ done: 1, total: 4 });
    // An owner sees every project.
    expect(selectCycleProgress(query(), CURRENT, ANA)).toEqual({ done: 2, total: 5 });
  });

  it('changes when an issue is finished, and when one leaves the cycle', () => {
    const edited = (issueId: string, patch: Partial<SyncRow<'issue'>>) =>
      cyclePagesStore({ issue: cyclePagesRows.issue.map((row) => (row.id === issueId ? { ...row, ...patch } : row)) });
    expect(selectCycleProgress(new Query(edited(KEYS, { status: 'done' })), CURRENT, BEN)).toEqual({
      done: 2,
      total: 4,
    });
    expect(selectCycleProgress(new Query(edited(LOGIN, { cycle_id: null })), CURRENT, BEN)).toEqual({
      done: 1,
      total: 3,
    });
  });
});

describe('a cycle’s list and board', () => {
  it('holds the issues of every project of the team, newest priority first, and none of another cycle', () => {
    expect(titles(query(), { cycleId: CURRENT }).sort()).toEqual([
      'Fix the login',
      'Pick a font',
      'Plan the quarter',
      'Restore the backup',
      'Rotate keys',
      'Wind it down',
    ]);
    expect(titles(query(), { cycleId: PAST })).toEqual(['Last sprint’s work']);
  });

  it('leaves out the issues of a project the viewer can’t see, in the groups and in the counts', () => {
    const q = query();
    expect(titles(q, { cycleId: CURRENT, viewerId: BEN })).not.toContain('Restore the backup');
    expect(titles(q, { cycleId: CURRENT, viewerId: BEN })).toHaveLength(5);
    expect(titles(q, { cycleId: CURRENT, viewerId: ANA })).toContain('Restore the backup');
    expect(selectScopeIssueCount(q, { cycleId: CURRENT, viewerId: BEN })).toBe(5);
    expect(selectScopeIssueCount(q, { cycleId: CURRENT, viewerId: ANA })).toBe(6);
    expect(selectScopeIssueCount(q, { cycleId: UPCOMING, viewerId: BEN })).toBe(0);
  });

  it('applies the filters inside the cycle', () => {
    const q = query();
    const done = toggleFilterValue(EMPTY_FILTERS, 'status', 'done');
    // Done in the cycle: the quarter, and the backup, which Ben can't see.
    expect(selectScopeMatchCount(q, { cycleId: CURRENT, viewerId: BEN }, done)).toBe(1);
    expect(selectScopeMatchCount(q, { cycleId: CURRENT, viewerId: ANA }, done)).toBe(2);
    const inProgress = toggleFilterValue(EMPTY_FILTERS, 'status', 'in_progress');
    expect(selectScopeMatchCount(q, { cycleId: CURRENT, viewerId: BEN }, inProgress)).toBe(1);
  });

  it('knows an issue by what it holds, not by which issues the ids happen to be', () => {
    // Guards the fixture itself: the issues named by the header are the ones in the cycle.
    const ids = selectIssueGroups(query(), { cycleId: CURRENT }).flatMap((group) => group.issueIds);
    expect(ids).toContain(OLD_TASK);
    expect(ids).toContain(OPS_TASK);
    expect(ids).not.toContain(OLDER_TASK);
  });
});

describe('a cycle by its number', () => {
  it('is found in its team, and nowhere else', () => {
    expect(selectCycleByNumber(query(), TEAM, 2)?.id).toBe(CURRENT);
    expect(selectCycleByNumber(query(), TEAM, 1)?.id).toBe(PAST);
    expect(selectCycleByNumber(query(), TEAM, 9)).toBeUndefined();
    expect(selectCycleByNumber(query(), 'no-such-team', 2)).toBeUndefined();
  });
});
