import { optimisticMutators, type SyncRow } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { ANA, id, rows, SEC, TEAM, WEB } from '../local-db/testing';
import { indexTopic } from './indexes';
import {
  Query,
  selectCycleProgress,
  selectCyclesOf,
  selectIssueCycle,
  selectIssueGroups,
  selectScopeIssueCount,
} from './query';
import { Store } from './store';
import type { OptimisticLayer } from './view';

// #421: the local store reads cycles without a scan: issues by cycle and status, a team's cycles in date order, a
// cycle's progress. The UI issues (#426, #427) only call these selectors.

const OTHER_TEAM = id('b2');
const CYCLE_1 = id('e1');
const CYCLE_2 = id('e2');
const CYCLE_3 = id('e3');
const FOREIGN = id('e9');

const cycle = (cycleId: string, number: number, startsOn: string, teamId = TEAM): SyncRow<'cycle'> => ({
  ...rows.cycle(cycleId, number, teamId),
  starts_on: startsOn,
  ends_on: startsOn,
});
const issue = (n: number, fields: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  ...rows.issue(id(`d${n}`), WEB, n),
  ...fields,
});

function loaded(issues: SyncRow<'issue'>[]): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      team: [rows.team(), rows.team(OTHER_TEAM)],
      // Out of date order on purpose.
      cycle: [
        cycle(CYCLE_2, 2, '2026-12-28'),
        cycle(CYCLE_1, 1, '2026-12-14'),
        cycle(CYCLE_3, 3, '2027-01-11'),
        cycle(FOREIGN, 1, '2026-12-14', OTHER_TEAM),
      ],
      project: [rows.project(WEB, 'WEB'), rows.project(SEC, 'SEC')],
      issue: issues,
    });
    tx.setStatus('ready');
  });
  return store;
}

const query = (store: Store) => new Query(store);

/** The layer of a queued `issue.set_cycle`, made with the shared mutator the engine replays. */
function setCycle(mutationId: string, issueId: string, cycleId: string | null): OptimisticLayer {
  return {
    id: mutationId,
    apply: (view) =>
      optimisticMutators['issue.set_cycle'](
        view,
        { issue_id: issueId, cycle_id: cycleId },
        { userId: ANA, workspaceId: id('1'), mutationId, at: '2026-12-15T09:00:00.000Z', result: null },
      ),
  };
}

describe('cycles in the local store', () => {
  it('lists a team’s cycles earliest first, and only its own', () => {
    const store = loaded([]);
    expect(selectCyclesOf(query(store), TEAM).map((row) => row.id)).toEqual([CYCLE_1, CYCLE_2, CYCLE_3]);
    expect(selectCyclesOf(query(store), OTHER_TEAM).map((row) => row.id)).toEqual([FOREIGN]);
    expect(selectCyclesOf(query(store), id('b9'))).toEqual([]);
  });

  it('groups a cycle’s issues by status, whichever project they are in, and leaves out issues in no cycle', () => {
    const store = loaded([
      issue(1, { cycle_id: CYCLE_1, status: 'in_progress' }),
      { ...rows.issue(id('d2'), SEC, 1), cycle_id: CYCLE_1, status: 'todo' },
      issue(3, { cycle_id: CYCLE_2 }),
      issue(4),
    ]);
    const groups = selectIssueGroups(query(store), { cycleId: CYCLE_1 });
    expect(groups.find((group) => group.status === 'in_progress')?.issueIds).toEqual([id('d1')]);
    expect(groups.find((group) => group.status === 'todo')?.issueIds).toEqual([id('d2')]);
    expect(selectScopeIssueCount(query(store), { cycleId: CYCLE_1 })).toBe(2);
    expect(selectScopeIssueCount(query(store), { cycleId: CYCLE_2 })).toBe(1);
    expect(selectScopeIssueCount(query(store), { cycleId: CYCLE_3 })).toBe(0);
  });

  it('finds the cycle of an issue, and counts progress as a project does: Canceled in neither number', () => {
    const store = loaded([
      issue(1, { cycle_id: CYCLE_1, status: 'done' }),
      issue(2, { cycle_id: CYCLE_1, status: 'done' }),
      issue(3, { cycle_id: CYCLE_1, status: 'todo' }),
      issue(4, { cycle_id: CYCLE_1, status: 'canceled' }),
      issue(5),
    ]);
    expect(selectIssueCycle(query(store), id('d1'))?.id).toBe(CYCLE_1);
    expect(selectIssueCycle(query(store), id('d5'))).toBeUndefined();
    expect(selectCycleProgress(query(store), CYCLE_1)).toEqual({ done: 2, total: 3 });
    expect(selectCycleProgress(query(store), CYCLE_2)).toEqual({ done: 0, total: 0 });
  });

  it('moves an issue between cycle groups when its cycle is set optimistically, and back when the layer leaves', () => {
    const store = loaded([issue(1)]);
    const first = vi.fn();
    const second = vi.fn();
    for (const topic of [
      indexTopic('issuesByCycleStatus', `${CYCLE_1}:todo`),
      indexTopic('issuesByCycleStatus', `${CYCLE_2}:todo`),
    ]) {
      store.version(topic);
    }
    store.watch({ notify: first }, [indexTopic('issuesByCycleStatus', `${CYCLE_1}:todo`)]);
    store.watch({ notify: second }, [indexTopic('issuesByCycleStatus', `${CYCLE_2}:todo`)]);

    store.batch((tx) => tx.addLayers([setCycle('m1', id('d1'), CYCLE_1)]));
    expect(store.groupIds('issuesByCycleStatus', `${CYCLE_1}:todo`)).toEqual([id('d1')]);
    expect(store.row('issue', id('d1'))?.cycle_id).toBe(CYCLE_1);
    expect(store.confirmed.issue.get(id('d1'))?.cycle_id).toBeNull();

    store.batch((tx) => tx.replaceLayers([setCycle('m1', id('d1'), CYCLE_1), setCycle('m2', id('d1'), CYCLE_2)]));
    expect(store.groupIds('issuesByCycleStatus', `${CYCLE_1}:todo`)).toEqual([]);
    expect(store.groupIds('issuesByCycleStatus', `${CYCLE_2}:todo`)).toEqual([id('d1')]);

    store.batch((tx) => tx.removeLayers(['m1', 'm2']));
    expect(store.groupIds('issuesByCycleStatus', `${CYCLE_2}:todo`)).toEqual([]);
    expect(first).toHaveBeenCalled();
    expect(second).toHaveBeenCalled();
  });

  it('does not show a cycle of another team on an issue, as the server would refuse it', () => {
    const store = loaded([issue(1, { cycle_id: CYCLE_1 })]);
    store.batch((tx) => tx.addLayers([setCycle('m1', id('d1'), FOREIGN)]));
    expect(store.row('issue', id('d1'))?.cycle_id).toBe(CYCLE_1);
    // Taking it out of its cycle needs nothing from the copy.
    store.batch((tx) => tx.replaceLayers([setCycle('m2', id('d1'), null)]));
    expect(store.row('issue', id('d1'))?.cycle_id).toBeNull();
  });
});
