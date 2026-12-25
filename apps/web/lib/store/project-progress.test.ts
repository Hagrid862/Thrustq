import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { projectProgressLabel, projectProgressText } from '../project/progress';
import { Query, selectArchivedIssueIds, selectProjectPoints, selectProjectProgress } from './query';
import { OPS, SECURITY, sidebarRows, WEBSITE } from './sidebar-fixture';
import { Store } from './store';

// #205: a project's progress is its issues in Done out of its issues except the Canceled ones. A Canceled issue
// ("won't be done", glossary) is neither done nor left to do, so it is in neither number.

const issue = (n: number, projectId: string, status: SyncRow<'issue'>['status']): SyncRow<'issue'> => ({
  ...rows.issue(id(`d${n}`), projectId, n),
  status,
});

function storeWith(issues: SyncRow<'issue'>[]): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...sidebarRows, issue: issues });
    tx.setStatus('ready');
  });
  return store;
}

const progress = (store: Store, projectId: string) => selectProjectProgress(new Query(store), projectId);

describe('selectProjectProgress', () => {
  it('counts the issues in Done out of all of them', () => {
    const store = storeWith([
      issue(1, WEBSITE, 'done'),
      issue(2, WEBSITE, 'done'),
      issue(3, WEBSITE, 'in_progress'),
      issue(4, WEBSITE, 'in_review'),
      issue(5, WEBSITE, 'todo'),
      issue(6, WEBSITE, 'backlog'),
    ]);
    expect(progress(store, WEBSITE)).toEqual({ done: 2, total: 6 });
  });

  it('still counts an archived issue: it left the lists, not the work (#697)', () => {
    const store = storeWith([
      { ...issue(1, WEBSITE, 'done'), archived_at: '2026-12-20T10:00:00.000Z' },
      issue(2, WEBSITE, 'todo'),
    ]);
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 2 });
    const query = new Query(store);
    expect(query.ids('issuesByProjectStatus', `${WEBSITE}:done`)).toEqual([]);
    expect(selectArchivedIssueIds(query)).toEqual([id('d1')]);
  });

  it('leaves Canceled issues out of both numbers', () => {
    const store = storeWith([
      issue(1, WEBSITE, 'done'),
      issue(2, WEBSITE, 'todo'),
      issue(3, WEBSITE, 'canceled'),
      issue(4, WEBSITE, 'canceled'),
    ]);
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 2 });
  });

  it('is 0 of 0 for a project with no issues, and for one whose issues are all Canceled', () => {
    const store = storeWith([issue(1, SECURITY, 'canceled'), issue(2, SECURITY, 'canceled')]);
    expect(progress(store, WEBSITE)).toEqual({ done: 0, total: 0 });
    expect(progress(store, SECURITY)).toEqual({ done: 0, total: 0 });
  });

  it('is 100% when everything left is Done, whatever was Canceled on the way', () => {
    const store = storeWith([issue(1, WEBSITE, 'done'), issue(2, WEBSITE, 'canceled')]);
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 1 });
  });

  it('counts only the issues of that project', () => {
    const store = storeWith([issue(1, WEBSITE, 'done'), issue(2, OPS, 'todo'), issue(3, SECURITY, 'done')]);
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 1 });
    expect(progress(store, OPS)).toEqual({ done: 0, total: 1 });
  });

  it('counts sub-issues like any other issue of the project', () => {
    const store = storeWith([
      issue(1, WEBSITE, 'in_progress'),
      { ...issue(2, WEBSITE, 'done'), parent_id: id('d1') },
      { ...issue(3, WEBSITE, 'todo'), parent_id: id('d1') },
    ]);
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 3 });
  });

  it('follows a status change at once', () => {
    const store = storeWith([issue(1, WEBSITE, 'todo'), issue(2, WEBSITE, 'todo')]);
    expect(progress(store, WEBSITE)).toEqual({ done: 0, total: 2 });
    store.batch((tx) => tx.putConfirmed('issue', issue(1, WEBSITE, 'done')));
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 2 });
    store.batch((tx) => tx.putConfirmed('issue', issue(2, WEBSITE, 'canceled')));
    expect(progress(store, WEBSITE)).toEqual({ done: 1, total: 1 });
  });
});

describe('how progress reads', () => {
  it('is written "3/7" and read "3 of 7 issues done"', () => {
    expect(projectProgressText({ done: 3, total: 7 })).toBe('3/7');
    expect(projectProgressLabel({ done: 3, total: 7 })).toBe('3 of 7 issues done');
    expect(projectProgressLabel({ done: 1, total: 1 })).toBe('1 of 1 issue done');
  });
});

describe('selectProjectPoints (#775)', () => {
  const estimating = (issues: SyncRow<'issue'>[]) => {
    const store = storeWith(issues);
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...sidebarRows,
        team: sidebarRows.team.map((team) => ({ ...team, estimate_scale: 'linear' as const })),
        issue: issues,
      });
    });
    return store;
  };
  const points = (store: Store) => selectProjectPoints(new Query(store), WEBSITE);
  const issues = [
    { ...issue(1, WEBSITE, 'done'), estimate: 3 },
    { ...issue(2, WEBSITE, 'todo'), estimate: 5 },
    { ...issue(3, WEBSITE, 'canceled'), estimate: 2 },
    issue(4, WEBSITE, 'todo'),
  ];

  it('adds up the estimates of the done issues out of all but the canceled ones', () => {
    expect(points(estimating(issues))).toEqual({ done: 3, total: 8 });
  });

  it('shows none where the team does not estimate, or nothing is estimated', () => {
    expect(points(storeWith(issues))).toBeNull();
    expect(points(estimating([issue(4, WEBSITE, 'todo')]))).toBeNull();
  });
});
