import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, type FilterField, filtersFromFields, NO_ASSIGNEE } from '../filters/model';
import { id, rows, TEAM, WEB } from '../local-db/testing';
import { slowdown, timeCalibration } from '../testing/budget';
import { ANA_TASK, APP_TASK, KEYS, LOGIN, LOOSE, listStore, OLD_TASK } from './list-fixture';
import { Query, Selection, selectIssueGroups, selectScopeMatchCount, WORKFLOW_STATUS_ORDER } from './query';
import { ANA, BEN, OLD, SECURITY, WEBSITE } from './sidebar-fixture';
import type { Store } from './store';

// The filters of #198 applied to what the lists and the board read.

const BUG = id('e1');
const UI = id('e2');
const at = '2026-12-08T09:00:00.000Z';
const label = (labelId: string, name: string): SyncRow<'label'> => ({
  id: labelId,
  workspace_id: id('1'),
  name,
  color: 'red',
  description: '',
  parent_id: null,
  is_group: false,
  created_at: at,
  updated_at: at,
});
const link = (linkId: string, issueId: string, labelId: string): SyncRow<'issue_label'> => ({
  ...rows.issueLabel(linkId, issueId),
  label_id: labelId,
});

const store = listStore({
  label: [label(BUG, 'Bug'), label(UI, 'UI')],
  issue_label: [link(id('f11'), LOGIN, BUG), link(id('f12'), KEYS, UI), link(id('f13'), KEYS, BUG)],
});

const idsOf = (
  scope: Parameters<typeof selectIssueGroups>[1],
  filters: Partial<Record<FilterField, string[]>>,
  s: Store = store,
) =>
  new Set(
    selectIssueGroups(new Query(s), scope, undefined, filtersFromFields({ ...filters })).flatMap(
      (group) => group.issueIds,
    ),
  );

describe('filtered groups', () => {
  it('returns the groups as they are for no filter', () => {
    const query = new Query(store);
    expect(selectIssueGroups(query, { assigneeId: BEN }, undefined, EMPTY_FILTERS)).toEqual(
      selectIssueGroups(query, { assigneeId: BEN }),
    );
  });

  it('filters by status', () => {
    expect(idsOf({ assigneeId: BEN }, { status: ['todo'] })).toEqual(new Set([KEYS, OLD_TASK]));
    expect(idsOf({ assigneeId: BEN }, { status: ['todo', 'in_progress'] })).toEqual(new Set([KEYS, OLD_TASK, LOGIN]));
  });

  it('filters by priority', () => {
    const urgent = listStore({
      issue: [
        { ...rows.issue(LOGIN, WEB, 1), assignee_id: BEN, priority: 'urgent' },
        { ...rows.issue(KEYS, WEB, 2), assignee_id: BEN, priority: 'low' },
      ],
    });
    expect(idsOf({ assigneeId: BEN }, { priority: ['urgent'] }, urgent)).toEqual(new Set([LOGIN]));
  });

  it('filters by label: an issue with any of the selected labels', () => {
    expect(idsOf({ assigneeId: BEN }, { label: [BUG] })).toEqual(new Set([LOGIN, KEYS]));
    expect(idsOf({ assigneeId: BEN }, { label: [UI] })).toEqual(new Set([KEYS]));
    expect(idsOf({ assigneeId: BEN }, { label: [UI, BUG] })).toEqual(new Set([LOGIN, KEYS]));
    expect(idsOf({ assigneeId: BEN }, { label: [id('e9')] })).toEqual(new Set());
  });

  it('filters a team’s list by assignee, with "none" for the unassigned', () => {
    const scope = { teamId: TEAM, viewerId: ANA };
    expect(idsOf(scope, { assignee: [ANA] })).toEqual(new Set([ANA_TASK, id('d16')]));
    expect(idsOf(scope, { assignee: [NO_ASSIGNEE] })).toEqual(new Set([LOOSE]));
    expect(idsOf(scope, { assignee: [BEN, NO_ASSIGNEE] })).toEqual(new Set([LOGIN, KEYS, OLD_TASK, LOOSE]));
  });

  it('filters a team’s list by project', () => {
    const scope = { teamId: TEAM, viewerId: BEN };
    expect(idsOf(scope, { project: [SECURITY] })).toEqual(new Set([KEYS]));
    expect(idsOf(scope, { project: [SECURITY, OLD, WEBSITE] })).toEqual(new Set([KEYS, OLD_TASK, LOOSE]));
  });

  it('combines fields with AND', () => {
    const scope = { teamId: TEAM, viewerId: BEN };
    expect(idsOf(scope, { status: ['todo'], assignee: [BEN], label: [BUG] })).toEqual(new Set([KEYS]));
    expect(idsOf(scope, { status: ['in_progress'], label: [UI] })).toEqual(new Set());
  });

  it('never lets the filters widen the scope', () => {
    expect(idsOf({ assigneeId: BEN }, { assignee: [ANA] })).toEqual(new Set());
    expect(idsOf({ teamId: TEAM, viewerId: BEN }, { project: [id('c3')] })).toEqual(new Set());
    expect(idsOf({ assigneeId: BEN }, { project: [APP_TASK] })).toEqual(new Set());
  });

  it('keeps every column of a board, empty or not', () => {
    const groups = selectIssueGroups(
      new Query(store),
      { assigneeId: BEN },
      WORKFLOW_STATUS_ORDER,
      filtersFromFields({ status: ['todo'] }),
    );
    expect(groups.map((group) => group.status)).toEqual(WORKFLOW_STATUS_ORDER);
    expect(new Set(groups.find((group) => group.status === 'todo')?.issueIds)).toEqual(new Set([KEYS, OLD_TASK]));
    expect(groups.filter((group) => group.issueIds.length === 0)).toHaveLength(7);
  });

  it('counts the matches in every status', () => {
    const query = new Query(store);
    expect(selectScopeMatchCount(query, { assigneeId: BEN }, EMPTY_FILTERS)).toBe(3);
    expect(selectScopeMatchCount(query, { assigneeId: BEN }, filtersFromFields({ status: ['done'] }))).toBe(0);
    expect(selectScopeMatchCount(query, { assigneeId: BEN }, filtersFromFields({ status: ['todo'] }))).toBe(2);
  });
});

describe('a filtered selection follows the data', () => {
  const ids = (selection: Selection<ReturnType<typeof selectIssueGroups>>) =>
    selection.getSnapshot().flatMap((group) => group.issueIds);

  it('gains an issue when its assignee becomes a selected one, and loses it when it stops', () => {
    const s = listStore();
    const selection = new Selection(s, (query) =>
      selectIssueGroups(query, { projectId: WEB }, undefined, filtersFromFields({ assignee: [ANA] })),
    );
    expect(ids(selection)).toEqual([ANA_TASK]);
    let heard = 0;
    selection.subscribe(() => {
      heard += 1;
    });

    s.batch((tx) =>
      tx.addLayers([
        {
          id: 'm1',
          apply: (view) => {
            const row = view.get('issue', LOGIN);
            if (row) view.put('issue', { ...row, assignee_id: ANA });
          },
        },
      ]),
    );
    expect(heard).toBeGreaterThan(0);
    expect(new Set(ids(selection))).toEqual(new Set([ANA_TASK, LOGIN]));

    s.batch((tx) =>
      tx.addLayers([
        {
          id: 'm2',
          apply: (view) => {
            const row = view.get('issue', ANA_TASK);
            if (row) view.put('issue', { ...row, assignee_id: BEN });
          },
        },
      ]),
    );
    expect(ids(selection)).toEqual([LOGIN]);
  });

  it('follows a label added to an issue', () => {
    const s = listStore({ label: [label(BUG, 'Bug')], issue_label: [] });
    const selection = new Selection(s, (query) =>
      selectIssueGroups(query, { assigneeId: BEN }, undefined, filtersFromFields({ label: [BUG] })),
    );
    expect(ids(selection)).toEqual([]);
    s.batch((tx) =>
      tx.addLayers([
        {
          id: 'm1',
          apply: (view) => view.put('issue_label', link(id('f21'), KEYS, BUG)),
        },
      ]),
    );
    expect(ids(selection)).toEqual([KEYS]);
  });

  it('keeps its result, and tells nobody, when an unrelated field of an issue changes', () => {
    const s = listStore();
    const selection = new Selection(s, (query) =>
      selectIssueGroups(query, { assigneeId: BEN }, undefined, filtersFromFields({ status: ['todo'] })),
    );
    const before = selection.getSnapshot();
    s.batch((tx) =>
      tx.addLayers([
        {
          id: 'm1',
          apply: (view) => {
            const row = view.get('issue', KEYS);
            if (row) view.put('issue', { ...row, title: 'Renamed' });
          },
        },
      ]),
    );
    expect(selection.getSnapshot()).toBe(before);
  });
});

describe('1,000 issues', () => {
  const ISSUES = 1_000;
  const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
  const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
  /** The budget of #198 for filtering one project of 1,000 issues, in ms. A laptop needs about 1 to 3; CI is slower. */
  const BUDGET = 50;
  const RUNS = 5;

  function bigStore() {
    const labels = Array.from({ length: 8 }, (_, n) => label(id(`e${n + 10}`), `Label ${n}`));
    const issues = Array.from({ length: ISSUES }, (_, i) => ({
      ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
      status: STATUSES[i % STATUSES.length] as SyncRow<'issue'>['status'],
      priority: PRIORITIES[i % PRIORITIES.length] as SyncRow<'issue'>['priority'],
      assignee_id: i % 3 === 0 ? ANA : i % 3 === 1 ? BEN : null,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    }));
    const links = issues.flatMap((issue, i) =>
      [i % 8, (i + 3) % 8].map((n) =>
        link(id(`2${(i * 2 + n).toString(16).padStart(6, '0')}`), issue.id, labels[n]?.id as string),
      ),
    );
    return listStore({ issue: issues, label: labels, issue_label: links });
  }

  it('filter within the budget, with every field set', () => {
    const s = bigStore();
    const filters = filtersFromFields({
      status: ['todo', 'in_progress', 'in_review'],
      priority: ['urgent', 'high', 'medium'],
      label: [id('e10'), id('e11'), id('e12')],
      assignee: [ANA, NO_ASSIGNEE],
    });
    const times: number[] = [];
    const calibration: number[] = [];
    let matches = 0;
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      // A new selection each run: the first read of a filter, the cost of a change in the panel.
      const selection = new Selection(s, (query) => selectIssueGroups(query, { projectId: WEB }, undefined, filters));
      const start = performance.now();
      matches = selection.getSnapshot().reduce((sum, group) => sum + group.issueIds.length, 0);
      times.push(performance.now() - start);
    }
    const best = Math.min(...times);
    const factor = slowdown(calibration);
    console.info(
      `1,000 issues, all four filters (best of ${RUNS}, machine slowdown ${factor.toFixed(1)}x): ` +
        `${best.toFixed(1)} ms for ${matches} matches`,
    );
    expect(matches).toBeGreaterThan(0);
    expect(matches).toBeLessThan(ISSUES);
    expect(best).toBeLessThan(BUDGET * factor);
  });
});
