import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions, type SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { filtersFromFields } from '../filters/model';
import { BEN, id, rows, TEAM, WEB } from '../local-db/testing';
import { BUG, FEATURE, issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { Store } from '../store/store';
import {
  compareBy,
  createInGroupLabel,
  type DisplayGroupsInput,
  groupDefaults,
  issueOfItemKey,
  issuesOfItemKeys,
  itemKey,
  selectDisplayGroups,
  selectGroupName,
} from './groups';

const issue = (n: number, overrides: Partial<SyncRow<'issue'>>): SyncRow<'issue'> => ({
  ...rows.issue(id(`2${n}`), WEB, n),
  created_at: `2026-12-0${n}T09:00:00.000Z`,
  updated_at: `2026-12-1${n}T09:00:00.000Z`,
  ...overrides,
});

const one = issue(1, { title: 'Banana', priority: 'high', assignee_id: BEN, due_date: '2026-12-20' });
const two = issue(2, { title: 'apple', priority: 'urgent', status: 'in_progress' });
const three = issue(3, { title: 'Cherry', status: 'done', due_date: '2026-12-10' });

const store = new Store();
store.batch((tx) => {
  tx.replaceConfirmed({
    ...issueRows,
    issue: [one, two, three],
    issue_label: [
      { ...rows.issueLabel(id('f1'), one.id), label_id: BUG },
      { ...rows.issueLabel(id('f2'), one.id), label_id: FEATURE },
    ],
  });
  tx.setStatus('ready');
});
const query = new Query(store);

function groups(options: Partial<DisplayOptions> = {}, input: Partial<DisplayGroupsInput> = {}) {
  return selectDisplayGroups(query, {
    scope: { projectId: WEB },
    options: { ...DEFAULT_DISPLAY_OPTIONS, ...options },
    layout: 'list',
    userId: BEN,
    filtered: false,
    ...input,
  });
}
/** `[group name, issue numbers]` of each group. */
function shape(options: Partial<DisplayOptions> = {}, input: Partial<DisplayGroupsInput> = {}) {
  return groups(options, input).map((group) => [
    selectGroupName(query, group),
    group.issueIds.map((issueId) => store.row('issue', issueId)?.number),
  ]);
}

describe('selectDisplayGroups', () => {
  it('groups by status in the list order by default, and in workflow order on a board', () => {
    expect(shape()).toEqual([
      ['In Progress', [2]],
      ['In Review', []],
      ['Todo', [1]],
      ['Backlog', []],
      ['Done', [3]],
      ['Canceled', []],
    ]);
    expect(groups({}, { layout: 'board' })[0]?.key).toBe('status:backlog');
  });

  it('leaves completed issues and their groups out when asked to', () => {
    expect(shape({ show_completed: false }).map(([name]) => name)).toEqual([
      'In Progress',
      'In Review',
      'Todo',
      'Backlog',
    ]);
    expect(shape({ group_by: 'none', show_completed: false })).toEqual([['Issues', [2, 1]]]);
  });

  it('hides empty groups of a filtered list, unless asked to show them; a board keeps its columns', () => {
    const filters = filtersFromFields({ status: ['todo'] });
    expect(shape({}, { filters, filtered: true })).toEqual([['Todo', [1]]]);
    expect(groups({ show_empty_groups: true }, { filters, filtered: true })).toHaveLength(6);
    expect(groups({}, { filters, filtered: true, layout: 'board' })).toHaveLength(6);
  });

  it('orders the issues of a group, either way', () => {
    const order = (order_by: DisplayOptions['order_by'], reverse = false) =>
      shape({ group_by: 'none', order_by, reverse })[0]?.[1];
    expect(order('priority')).toEqual([2, 1, 3]);
    expect(order('priority', true)).toEqual([3, 1, 2]);
    expect(order('created')).toEqual([3, 2, 1]);
    expect(order('created', true)).toEqual([1, 2, 3]);
    expect(order('updated')).toEqual([3, 2, 1]);
    // No due date stays last in both directions.
    expect(order('due_date')).toEqual([3, 1, 2]);
    expect(order('due_date', true)).toEqual([1, 3, 2]);
    expect(order('title')).toEqual([2, 1, 3]);
    expect(order('title', true)).toEqual([3, 1, 2]);
  });

  it('orders by the nearest running SLA deadline, issues without one last (#708)', () => {
    const due = (n: number, at: string, done: string | null = null) =>
      issue(n, { sla_started_at: '2026-12-01T00:00:00.000Z', sla_breaches_at: at, sla_completed_at: done });
    const list = [
      issue(1, {}),
      due(2, '2026-12-09T00:00:00.000Z'),
      due(3, '2026-12-03T00:00:00.000Z'),
      due(4, '2026-12-02T00:00:00.000Z', '2026-12-01T01:00:00.000Z'),
    ];
    const order = (reverse: boolean) =>
      [...list].sort(compareBy({ order_by: 'sla', reverse })).map((row) => row.number);
    expect(order(false).slice(0, 2)).toEqual([3, 2]);
    expect(order(true).slice(0, 2)).toEqual([2, 3]);
  });

  it('groups by priority, showing all of them', () => {
    expect(shape({ group_by: 'priority' })).toEqual([
      ['Urgent', [2]],
      ['High', [1]],
      ['Medium', []],
      ['Low', []],
      ['No priority', [3]],
    ]);
  });

  it('groups by assignee: yourself first, nobody last, others only when asked to show the empty ones', () => {
    expect(shape({ group_by: 'assignee' })).toEqual([
      ['Ben', [1]],
      ['No assignee', [2, 3]],
    ]);
    const all = groups({ group_by: 'assignee', show_empty_groups: true }).map((group) => group.value);
    expect(all.length).toBeGreaterThan(2);
    expect(all[0]).toBe(BEN);
    expect(all.at(-1)).toBeNull();
  });

  it('puts an issue under each of its labels', () => {
    expect(shape({ group_by: 'label' })).toEqual([
      ['Bug', [1]],
      ['Feature', [1]],
      ['No label', [2, 3]],
    ]);
  });

  it('has no group for a label group, and names a grouped label with it', () => {
    const grouped = new Store();
    const base = issueRows.label[0] as SyncRow<'label'>;
    grouped.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        label: [
          { ...base, parent_id: id('c9') },
          { ...base, id: id('c9'), name: 'Type', is_group: true },
        ],
        issue: [one],
        issue_label: [{ ...rows.issueLabel(id('f1'), one.id), label_id: BUG }],
      });
      tx.setStatus('ready');
    });
    const view = new Query(grouped);
    const names = selectDisplayGroups(view, {
      scope: { projectId: WEB },
      options: { ...DEFAULT_DISPLAY_OPTIONS, group_by: 'label', show_empty_groups: true },
      layout: 'list',
      userId: BEN,
      filtered: false,
    }).map((group) => selectGroupName(view, group));
    expect(names).toEqual(['Type / Bug', 'No label']);
  });

  it('groups by cycle, and falls back to status for a grouping the page does not offer', () => {
    expect(shape({ group_by: 'cycle' })).toEqual([['No cycle', [2, 1, 3]]]);
    expect(groups({ group_by: 'project' })[0]?.grouping).toBe('status');
    expect(groups({ group_by: 'project' }, { scope: { teamId: TEAM, viewerId: BEN } })[0]?.grouping).toBe('project');
    // A board has columns, so it has no "No grouping".
    expect(groups({ group_by: 'none' }, { layout: 'board' })[0]?.grouping).toBe('status');
  });
});

describe('item keys', () => {
  it('are the issue’s ID, but one per label under label grouping', () => {
    expect(itemKey({ key: 'status:todo', grouping: 'status' }, 'a')).toBe('a');
    expect(itemKey({ key: 'label:x', grouping: 'label' }, 'a')).toBe('label:x~a');
    expect(issueOfItemKey('label:x~a')).toBe('a');
    expect(issueOfItemKey('a')).toBe('a');
    expect(issuesOfItemKeys(['label:x~a', 'label:y~a', 'label:y~b'])).toEqual(['a', 'b']);
  });
});

describe('groupDefaults', () => {
  it('starts a new issue in the group', () => {
    expect(groupDefaults({ grouping: 'priority', value: 'high' })).toEqual({ priority: 'high' });
    expect(groupDefaults({ grouping: 'label', value: 'l1' })).toEqual({ labelIds: ['l1'] });
    expect(groupDefaults({ grouping: 'assignee', value: null })).toEqual({});
    expect(createInGroupLabel('status', 'Todo')).toBe('Create Todo issue');
    expect(createInGroupLabel('assignee', 'Ben')).toBe('Create issue in Ben');
  });
});

describe('by estimate (#775)', () => {
  const estimated = new Store();
  estimated.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      team: [
        ...issueRows.team.map((team) => (team.id === TEAM ? { ...team, estimate_scale: 'tshirt' as const } : team)),
        // Another team's scale names nothing on this team's page.
        { ...rows.team(id('f9')), estimate_scale: 'fibonacci' as const },
      ],
      issue: [{ ...one, estimate: 2 }, { ...two, estimate: 8 }, three],
    });
    tx.setStatus('ready');
  });
  const read = new Query(estimated);
  const select = (options: Partial<DisplayOptions>) =>
    selectDisplayGroups(read, {
      scope: { projectId: WEB },
      options: { ...DEFAULT_DISPLAY_OPTIONS, ...options },
      layout: 'list',
      userId: BEN,
      filtered: false,
    }).map((group) => [
      selectGroupName(read, group),
      group.issueIds.map((issueId) => estimated.row('issue', issueId)?.number),
    ]);

  it('groups the largest first with none last, named as the scale calls them', () => {
    expect(select({ group_by: 'estimate' })).toEqual([
      ['XL', [2]],
      ['S', [1]],
      ['No estimate', [3]],
    ]);
    expect(groupDefaults({ grouping: 'estimate', value: '8' })).toEqual({ estimate: 8 });
  });

  it('orders the largest first, and keeps the issues with none last both ways', () => {
    expect(select({ group_by: 'none', order_by: 'estimate' })).toEqual([['Issues', [2, 1, 3]]]);
    expect(select({ group_by: 'none', order_by: 'estimate', reverse: true })).toEqual([['Issues', [1, 2, 3]]]);
  });
});
