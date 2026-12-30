import type { SavedViewFilters, SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { filtersFromFields, type IssueFilters, parseFilters } from '../filters/model';
import { id, rows, TEAM } from '../local-db/testing';
import { fromStoredFilters, TEAM_FILTER_FIELDS } from '../saved-views/model';
import { ANA_TASK, KEYS, LOGIN, LOOSE, listStore, OLD_TASK } from './list-fixture';
import { Query, selectIssueGroups } from './query';
import { ANA, BEN, OLD, SECURITY, WEBSITE } from './sidebar-fixture';

// Filters v2 (#420) reads what the MVP stored: an address and a saved view written before keep their result.
// The examples are the ones the MVP tests of #198 pinned, as the addresses and the `saved_view.filters` JSON that were
// in use then, with the issues they gave. They must not change.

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
const LABELS_OF: Record<string, string[]> = { [LOGIN]: [BUG], [KEYS]: [UI, BUG] };

const BEN_SCOPE = { assigneeId: BEN };
const ANA_TEAM = { teamId: TEAM, viewerId: ANA };
const BEN_TEAM = { teamId: TEAM, viewerId: BEN };
const OPS_TASK = id('d16');

type Example = {
  name: string;
  scope: Parameters<typeof selectIssueGroups>[1];
  /** An address as the MVP wrote it. */
  url: string;
  /** The `saved_view.filters` the MVP wrote for the same filters (`null` is Unassigned). */
  stored: SavedViewFilters;
  /** The issues it gave then. */
  issues: string[];
};

const EXAMPLES: Example[] = [
  { name: 'one status', scope: BEN_SCOPE, url: '?status=todo', stored: { status: ['todo'] }, issues: [KEYS, OLD_TASK] },
  {
    name: 'two statuses as a comma list',
    scope: BEN_SCOPE,
    url: '?status=todo,in_progress',
    stored: { status: ['todo', 'in_progress'] },
    issues: [KEYS, OLD_TASK, LOGIN],
  },
  {
    name: 'two statuses as repeated parameters, out of order, one twice',
    scope: BEN_SCOPE,
    url: '?status=in_progress&status=todo&status=todo',
    stored: { status: ['in_progress', 'todo'] },
    issues: [KEYS, OLD_TASK, LOGIN],
  },
  { name: 'a label', scope: BEN_SCOPE, url: `?label=${UI}`, stored: { label_ids: [UI] }, issues: [KEYS] },
  {
    name: 'any of two labels',
    scope: BEN_SCOPE,
    url: `?label=${UI},${BUG}`,
    stored: { label_ids: [UI, BUG] },
    issues: [LOGIN, KEYS],
  },
  {
    name: 'a label nobody has',
    scope: BEN_SCOPE,
    url: `?label=${id('e9')}`,
    stored: { label_ids: [id('e9')] },
    issues: [],
  },
  {
    name: 'an assignee',
    scope: ANA_TEAM,
    url: `?assignee=${ANA}`,
    stored: { assignee_ids: [ANA] },
    issues: [ANA_TASK, OPS_TASK],
  },
  { name: 'unassigned', scope: ANA_TEAM, url: '?assignee=none', stored: { assignee_ids: [null] }, issues: [LOOSE] },
  {
    name: 'a person or unassigned',
    scope: ANA_TEAM,
    url: `?assignee=${BEN},none`,
    stored: { assignee_ids: [BEN, null] },
    issues: [LOGIN, KEYS, OLD_TASK, LOOSE],
  },
  {
    name: 'a project',
    scope: BEN_TEAM,
    url: `?project=${SECURITY}`,
    stored: { project_ids: [SECURITY] },
    issues: [KEYS],
  },
  {
    name: 'three projects',
    scope: BEN_TEAM,
    url: `?project=${SECURITY},${OLD},${WEBSITE}`,
    stored: { project_ids: [SECURITY, OLD, WEBSITE] },
    issues: [KEYS, OLD_TASK, LOOSE],
  },
  {
    name: 'status, assignee and label together',
    scope: BEN_TEAM,
    url: `?status=todo&assignee=${BEN}&label=${BUG}`,
    stored: { status: ['todo'], assignee_ids: [BEN], label_ids: [BUG] },
    issues: [KEYS],
  },
  {
    name: 'filters that exclude each other',
    scope: BEN_TEAM,
    url: `?status=in_progress&label=${UI}`,
    stored: { status: ['in_progress'], label_ids: [UI] },
    issues: [],
  },
  {
    name: 'a project that is not in the scope',
    scope: BEN_SCOPE,
    url: `?project=${id('c3')}`,
    stored: { project_ids: [id('c3')] },
    issues: [],
  },
  { name: 'no filter', scope: BEN_SCOPE, url: '', stored: {}, issues: [LOGIN, KEYS, OLD_TASK] },
  {
    name: 'a stored view with empty arrays, as saved when a field was cleared by hand',
    scope: BEN_SCOPE,
    url: '?status=&label=',
    stored: { status: [], label_ids: [], assignee_ids: [], project_ids: [], priority: [] },
    issues: [LOGIN, KEYS, OLD_TASK],
  },
];

const issuesOf = (scope: Example['scope'], filters: IssueFilters) =>
  new Set(selectIssueGroups(new Query(store), scope, undefined, filters).flatMap((group) => group.issueIds));

describe('what the MVP stored gives the same issues under v2', () => {
  for (const example of EXAMPLES) {
    it(`an address: ${example.name}`, () => {
      expect(issuesOf(example.scope, parseFilters(new URLSearchParams(example.url)))).toEqual(new Set(example.issues));
    });

    it(`a saved view: ${example.name}`, () => {
      expect(issuesOf(example.scope, fromStoredFilters(example.stored, TEAM_FILTER_FIELDS))).toEqual(
        new Set(example.issues),
      );
    });
  }

  it('reads the address and the stored view of an example as the same filters', () => {
    for (const example of EXAMPLES) {
      expect(fromStoredFilters(example.stored, TEAM_FILTER_FIELDS)).toEqual(
        parseFilters(new URLSearchParams(example.url)),
      );
    }
  });
});

describe('v2 filters on the same data', () => {
  const run = (url: string, scope: Example['scope'] = BEN_TEAM) =>
    issuesOf(scope, parseFilters(new URLSearchParams(url)));

  it('negates a field: is none of', () => {
    expect(run('?f=status:nin:todo')).toEqual(new Set([LOGIN, LOOSE]));
    expect(run(`?f=label:nin:${BUG}`)).toEqual(new Set([OLD_TASK, ANA_TASK, LOOSE]));
    expect(run(`?f=assignee:nin:${BEN}`)).toEqual(new Set([ANA_TASK, LOOSE]));
  });

  it('is empty and is not empty', () => {
    expect(run('?f=label:empty')).toEqual(new Set([OLD_TASK, ANA_TASK, LOOSE]));
    expect(run('?f=label:set')).toEqual(new Set([LOGIN, KEYS]));
    expect(run('?f=assignee:empty')).toEqual(new Set([LOOSE]));
  });

  it('matches any condition instead of all', () => {
    expect(run(`?status=in_progress&f=label:nin:${BUG}&match=any`)).toEqual(
      new Set([LOGIN, OLD_TASK, ANA_TASK, LOOSE]),
    );
    expect(run(`?status=in_progress&f=label:nin:${BUG}`)).toEqual(new Set());
  });
});

// Property: random MVP filters, written as the MVP wrote addresses and views, give what the MVP predicate gave.
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The five fields the MVP had: this property is about those only. */
type MvpField = 'status' | 'priority' | 'label' | 'assignee' | 'project';

describe('property: every MVP filter gives the same issues under v2, through the address and through a saved view', () => {
  const POOLS: Record<MvpField, string[]> = {
    status: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'],
    priority: ['urgent', 'high', 'medium', 'low', 'none'],
    label: [BUG, UI, id('e9')],
    assignee: [ANA, BEN, 'none'],
    project: [SECURITY, OLD, WEBSITE, id('c3')],
  };
  const scope = BEN_TEAM;
  const everyone = [...issuesOf(scope, filtersFromFields({}))];

  /** The MVP predicate (#198), as it was: AND across fields, OR within one, an empty field filters nothing. */
  function mvp(values: Record<MvpField, string[]>, issueId: string): boolean {
    const issue = store.row('issue', issueId);
    if (!issue) return false;
    const has = (field: MvpField, value: string) => values[field].length === 0 || values[field].includes(value);
    if (!has('status', issue.status)) return false;
    if (!has('priority', issue.priority)) return false;
    if (!has('assignee', issue.assignee_id ?? 'none')) return false;
    if (!has('project', issue.project_id)) return false;
    if (values.label.length > 0) return values.label.some((value) => (LABELS_OF[issueId] ?? []).includes(value));
    return true;
  }

  it('over 400 random filters', () => {
    const random = mulberry32(2026);
    for (let round = 0; round < 400; round++) {
      const values = Object.fromEntries(
        (Object.keys(POOLS) as MvpField[]).map((field) => [
          field,
          random() < 0.5 ? [] : (POOLS[field] ?? []).filter(() => random() < 0.4),
        ]),
      ) as Record<MvpField, string[]>;
      const url = new URLSearchParams(
        Object.entries(values).flatMap(([field, list]) => (list.length > 0 ? [[field, list.join(',')]] : [])),
      );
      const stored: SavedViewFilters = {
        ...(values.status.length && { status: values.status as never }),
        ...(values.priority.length && { priority: values.priority as never }),
        ...(values.label.length && { label_ids: values.label }),
        ...(values.assignee.length && { assignee_ids: values.assignee.map((v) => (v === 'none' ? null : v)) }),
        ...(values.project.length && { project_ids: values.project }),
      };
      const expected = new Set(everyone.filter((issueId) => mvp(values, issueId)));
      expect(issuesOf(scope, parseFilters(url, TEAM_FILTER_FIELDS))).toEqual(expected);
      expect(issuesOf(scope, fromStoredFilters(stored, TEAM_FILTER_FIELDS))).toEqual(expected);
    }
  });
});
