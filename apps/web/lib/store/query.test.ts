import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANA, BEN, id, OPS, rows, SEC, TEAM, WEB } from '../local-db/testing';
import {
  parseIssueKey,
  Query,
  Selection,
  sameResult,
  selectHasNewAssignment,
  selectIssueByKey,
  selectIssueGroups,
  selectIssueLabels,
  selectLabelByName,
  selectLabels,
  selectNewAssignmentCount,
  selectNewAssignmentIssueIds,
  selectProjectsOf,
  selectSubIssueProgress,
  selectTeamsOf,
  WORKFLOW_STATUS_ORDER,
} from './query';
import { Store } from './store';
import type { TableRows } from './tables';

const OTHER_TEAM = id('b2');

const issue = (suffix: string, projectId: string, number: number, fields: Partial<SyncRow<'issue'>> = {}) => ({
  ...rows.issue(id(suffix), projectId, number),
  ...fields,
});

function storeWith(extra: TableRows = {}): Store {
  const store = new Store();
  store.batch((tx) =>
    tx.replaceConfirmed({
      team: [rows.team(), { ...rows.team(OTHER_TEAM), name: 'Apps' }],
      team_member: [rows.teamMember(id('b3')), rows.teamMember(id('b4'), OTHER_TEAM)],
      project: [
        { ...rows.project(WEB, 'WEB'), name: 'Website' },
        { ...rows.project(SEC, 'SEC'), name: 'Security' },
        { ...rows.project(OPS, 'OPS'), archived_at: '2026-12-01T00:00:00.000Z' },
      ],
      issue: [
        issue('d1', WEB, 1, { status: 'in_progress', assignee_id: ANA }),
        issue('d2', WEB, 2, { priority: 'urgent' }),
        issue('d3', SEC, 1, { priority: 'high', assignee_id: ANA }),
        issue('d4', SEC, 2, { status: 'done' }),
      ],
      ...extra,
    }),
  );
  return store;
}

const run = <T>(store: Store, select: (query: Query) => T) => select(new Query(store));

describe('selectors', () => {
  afterEach(() => vi.restoreAllMocks());

  it('groups a project’s issues by status, active work first', () => {
    const groups = run(storeWith(), (query) => selectIssueGroups(query, { projectId: WEB }));
    expect(groups.map((group) => group.status)).toEqual([
      'in_progress',
      'in_review',
      'todo',
      'backlog',
      'done',
      'canceled',
      'duplicate',
    ]);
    expect(groups[0]?.issueIds).toEqual([id('d1')]);
    expect(groups[2]?.issueIds).toEqual([id('d2')]);
  });

  it('gives board columns in workflow order', () => {
    const columns = run(storeWith(), (query) => selectIssueGroups(query, { projectId: SEC }, WORKFLOW_STATUS_ORDER));
    expect(columns.map((column) => column.status)).toEqual(WORKFLOW_STATUS_ORDER);
  });

  it('merges a team’s projects in one order', () => {
    const groups = run(storeWith(), (query) => selectIssueGroups(query, { teamId: TEAM }));
    const todo = groups.find((group) => group.status === 'todo');
    expect(todo?.issueIds).toEqual([id('d2'), id('d3')]);
  });

  it('lists an assignee’s issues across projects', () => {
    const groups = run(storeWith(), (query) => selectIssueGroups(query, { assigneeId: ANA }));
    expect(groups.flatMap((group) => group.issueIds)).toEqual([id('d1'), id('d3')]);
  });

  it('resolves current and old keys, any case', () => {
    const store = storeWith({ issue_alias: [rows.alias(id('e1'), id('d1'), SEC, 7)] });
    expect(run(store, (query) => selectIssueByKey(query, 'web-2'))).toEqual({
      issue: store.row('issue', id('d2')),
      moved: false,
    });
    expect(run(store, (query) => selectIssueByKey(query, 'SEC-7'))).toEqual({
      issue: store.row('issue', id('d1')),
      moved: true,
    });
    expect(run(store, (query) => selectIssueByKey(query, 'SEC-8'))).toBeNull();
    expect(run(store, (query) => selectIssueByKey(query, 'NOPE-1'))).toBeNull();
    expect(run(store, (query) => selectIssueByKey(query, 'WEB 1'))).toBeNull();
  });

  it('parses issue keys', () => {
    expect(parseIssueKey(' web-42 ')).toEqual({ prefix: 'WEB', number: 42 });
    expect(parseIssueKey('WEB-0')).toBeNull();
    expect(parseIssueKey('W-1')).toBeNull();
  });

  it('looks up rows and keys without scanning a table', () => {
    const issues = Array.from({ length: 500 }, (_, i) => issue(`f${i.toString(16)}`, WEB, i + 10));
    const store = storeWith({ issue: issues });
    const iterate = vi.spyOn(Map.prototype, Symbol.iterator);
    const values = vi.spyOn(Map.prototype, 'values');
    const entries = vi.spyOn(Map.prototype, 'entries');
    const forEach = vi.spyOn(Map.prototype, 'forEach');
    expect(run(store, (query) => selectIssueByKey(query, 'WEB-300'))?.issue.number).toBe(300);
    expect(run(store, (query) => query.row('issue', id('f0')))?.number).toBe(10);
    for (const spy of [iterate, values, entries, forEach]) expect(spy).not.toHaveBeenCalled();
  });

  it('lists a person’s teams and a team’s live projects by name', () => {
    const store = storeWith();
    expect(run(store, (query) => selectTeamsOf(query, ANA)).map((team) => team.name)).toEqual(['Apps', 'Web']);
    expect(run(store, (query) => selectTeamsOf(query, BEN))).toEqual([]);
    expect(run(store, (query) => selectProjectsOf(query, TEAM)).map((project) => project.prefix)).toEqual([
      'SEC',
      'WEB',
    ]);
    expect(run(store, (query) => selectProjectsOf(query, TEAM, { archived: true }))).toHaveLength(3);
  });

  it('counts new assignments and marks their rows', () => {
    const store = storeWith({
      assignment_marker: [
        rows.marker(id('e1'), id('d1')),
        { ...rows.marker(id('e2'), id('d3')), assignment_seen_at: '2026-12-08T10:00:00.000Z' },
      ],
    });
    expect(run(store, (query) => selectNewAssignmentCount(query, ANA))).toBe(1);
    expect(run(store, (query) => selectHasNewAssignment(query, id('d1'), ANA))).toBe(true);
    expect(run(store, (query) => selectHasNewAssignment(query, id('d3'), ANA))).toBe(false);
    expect(run(store, (query) => selectHasNewAssignment(query, id('d1'), BEN))).toBe(false);
    expect(run(store, (query) => selectNewAssignmentIssueIds(query, ANA))).toEqual([id('d1')]);
    expect(run(store, (query) => selectNewAssignmentIssueIds(query, BEN))).toEqual([]);
  });

  it('counts no new assignment on an archived issue, which My issues does not list', () => {
    const store = storeWith({
      issue: [{ ...issue('d1', WEB, 1), archived_at: '2026-12-08T10:00:00.000Z' }],
      assignment_marker: [rows.marker(id('e1'), id('d1'))],
    });
    expect(run(store, (query) => selectNewAssignmentCount(query, ANA))).toBe(0);
    expect(run(store, (query) => selectNewAssignmentIssueIds(query, ANA))).toEqual([]);
  });

  it('gives an issue’s labels by name', () => {
    const label = (suffix: string, name: string): SyncRow<'label'> => ({
      id: id(suffix),
      workspace_id: id('1'),
      name,
      color: 'red',
      description: '',
      parent_id: null,
      is_group: false,
      created_at: '2026-12-08T09:00:00.000Z',
      updated_at: '2026-12-08T09:00:00.000Z',
    });
    const store = storeWith({
      label: [label('f1', 'Bug'), label('f2', 'Api')],
      issue_label: [
        { ...rows.issueLabel(id('e1'), id('d1')), label_id: id('f1') },
        { ...rows.issueLabel(id('e2'), id('d1')), label_id: id('f2') },
      ],
    });
    expect(run(store, (query) => selectIssueLabels(query, id('d1'))).map((row) => row.name)).toEqual(['Api', 'Bug']);
  });

  it('gives the workspace’s labels by name, and finds one by name ignoring case', () => {
    const label = (suffix: string, name: string): SyncRow<'label'> => ({
      id: id(suffix),
      workspace_id: id('1'),
      name,
      color: 'green',
      description: '',
      parent_id: null,
      is_group: false,
      created_at: '2026-12-08T09:00:00.000Z',
      updated_at: '2026-12-08T09:00:00.000Z',
    });
    const store = storeWith({ label: [label('f1', 'Bug'), label('f2', 'Api'), label('f3', 'Needs design')] });
    expect(run(store, selectLabels).map((row) => row.name)).toEqual(['Api', 'Bug', 'Needs design']);
    expect(run(store, (query) => selectLabelByName(query, '  needs DESIGN '))?.id).toBe(id('f3'));
    expect(run(store, (query) => selectLabelByName(query, 'Design'))).toBeUndefined();
    expect(run(storeWith(), selectLabels)).toEqual([]);
  });
});

describe('Selection', () => {
  it('returns the same snapshot until something it read changes', () => {
    const store = storeWith();
    const select = vi.fn((query: Query) => selectIssueGroups(query, { projectId: WEB }));
    const selection = new Selection(store, select);
    const first = selection.getSnapshot();
    expect(selection.getSnapshot()).toBe(first);
    // Another project, another issue's title: not read, not recomputed.
    store.batch((tx) => tx.putConfirmed('issue', issue('d3', SEC, 1, { status: 'canceled' })));
    store.batch((tx) => tx.putConfirmed('issue', issue('d2', WEB, 2, { priority: 'urgent', title: 'New' })));
    expect(selection.getSnapshot()).toBe(first);
    expect(select).toHaveBeenCalledTimes(1);
    store.batch((tx) => tx.putConfirmed('issue', issue('d2', WEB, 2, { status: 'done' })));
    expect(selection.getSnapshot()).not.toBe(first);
  });

  it('keeps the previous snapshot when a recompute gives an equal result', () => {
    const store = storeWith();
    const selection = new Selection(store, (query) => selectTeamsOf(query, ANA).map((team) => team.id));
    const first = selection.getSnapshot();
    store.batch((tx) => tx.putConfirmed('team', { ...rows.team(), updated_at: '2026-12-09T00:00:00.000Z' }));
    expect(selection.getSnapshot()).toBe(first);
  });

  it('notifies its listener once per batch that changed what it read, and follows new dependencies', () => {
    const store = storeWith();
    let key = 'WEB-1';
    const selection = new Selection(store, (query) => selectIssueByKey(query, key));
    selection.getSnapshot();
    const listener = vi.fn();
    const unsubscribe = selection.subscribe(listener);
    store.batch((tx) => tx.putConfirmed('issue', issue('d4', SEC, 2, { status: 'todo' })));
    expect(listener).not.toHaveBeenCalled();
    store.batch((tx) => tx.putConfirmed('issue', issue('d1', WEB, 1, { title: 'Renamed' })));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(selection.getSnapshot()?.issue.title).toBe('Renamed');
    // An issue key that doesn't exist yet: the selection hears when it appears.
    key = 'WEB-9';
    store.batch((tx) => tx.putConfirmed('issue', issue('d1', WEB, 1, { title: 'Again' })));
    expect(selection.getSnapshot()).toBeNull();
    store.batch((tx) => tx.putConfirmed('issue', issue('d9', WEB, 9)));
    expect(listener).toHaveBeenCalledTimes(3);
    expect(selection.getSnapshot()?.issue.id).toBe(id('d9'));
    unsubscribe();
    store.batch((tx) => tx.putConfirmed('issue', issue('d9', WEB, 9, { title: 'Gone' })));
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('compares results three levels deep', () => {
    const ids = ['a'];
    expect(sameResult([{ status: 'todo', issueIds: ids }], [{ status: 'todo', issueIds: ids }])).toBe(true);
    expect(sameResult([{ status: 'todo', issueIds: ['a'] }], [{ status: 'todo', issueIds: ['b'] }])).toBe(false);
    expect(sameResult({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameResult(new Map(), new Map())).toBe(false);
  });

  it('counts the sub-issues of an issue and how many are done, and lists them oldest first', () => {
    const store = storeWith();
    const child = (suffix: string, number: number, fields: Partial<SyncRow<'issue'>>) =>
      issue(suffix, WEB, number, { parent_id: id('d1'), ...fields });
    store.batch((tx) => {
      tx.putConfirmed('issue', issue('d1', WEB, 1));
      tx.putConfirmed('issue', child('d2', 2, { status: 'done', created_at: '2026-12-02T00:00:00.000Z' }));
      tx.putConfirmed(
        'issue',
        child('d3', 3, { status: 'todo', priority: 'urgent', created_at: '2026-12-01T00:00:00.000Z' }),
      );
      tx.putConfirmed('issue', child('d4', 4, { status: 'canceled', created_at: '2026-12-03T00:00:00.000Z' }));
      tx.putConfirmed('issue', issue('d5', WEB, 5, { status: 'done' }));
    });
    const query = new Query(store);
    expect(selectSubIssueProgress(query, id('d1'))).toEqual({ done: 1, total: 3 });
    expect(selectSubIssueProgress(query, id('d5'))).toEqual({ done: 0, total: 0 });
    // Creation order, whatever the priority: the order they were broken down in.
    expect(query.ids('issuesByParent', id('d1'))).toEqual([id('d3'), id('d2'), id('d4')]);
  });
});
