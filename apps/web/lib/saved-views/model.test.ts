import { ISSUE_FILTER_FIELDS } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, filtersFromFields, filterValues, type IssueFilters, NO_ASSIGNEE } from '../filters/model';
import {
  CYCLE_PAGE_FILTER_FIELDS,
  copyName,
  filterFieldsOf,
  fromStoredFilters,
  isChanged,
  MY_ISSUES_FILTER_FIELDS,
  PROJECT_FILTER_FIELDS,
  TEAM_FILTER_FIELDS,
  targetOf,
  toStoredFilters,
  viewNameMessage,
} from './model';

const ANA = '00000000-0000-4000-8000-0000000000a1';
const BUG = '00000000-0000-4000-8000-0000000000c3';
const WEB = '00000000-0000-4000-8000-0000000000c1';

const all: IssueFilters = filtersFromFields({
  status: ['todo', 'in_progress'],
  priority: ['urgent'],
  label: [BUG],
  assignee: [NO_ASSIGNEE, ANA],
  project: [WEB],
});

describe('filters of a saved view', () => {
  it('are stored as v2: match and conditions, with Unassigned as null', () => {
    expect(toStoredFilters(EMPTY_FILTERS)).toEqual({ version: 2, match: 'all', conditions: [] });
    expect(toStoredFilters(all)).toEqual({
      version: 2,
      match: 'all',
      conditions: [
        { field: 'status', op: 'is_any_of', values: ['todo', 'in_progress'] },
        { field: 'priority', op: 'is_any_of', values: ['urgent'] },
        { field: 'label', op: 'is_any_of', values: [BUG] },
        { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
        { field: 'project', op: 'is_any_of', values: [WEB] },
      ],
    });
  });

  it('store match any and every operator, and read them back', () => {
    const filters: IssueFilters = {
      version: 2,
      match: 'any',
      conditions: [
        { field: 'status', op: 'is_none_of', values: ['done'] },
        { field: 'assignee', op: 'is_empty' },
      ],
    };
    expect(toStoredFilters(filters)).toEqual(filters);
    expect(fromStoredFilters(toStoredFilters(filters), TEAM_FILTER_FIELDS)).toEqual(filters);
  });

  it('come back as the page’s filters, in canonical order', () => {
    expect(fromStoredFilters(toStoredFilters(all), TEAM_FILTER_FIELDS)).toEqual(all);
    expect(fromStoredFilters({ status: ['done', 'todo'], priority: ['low', 'urgent'] }, TEAM_FILTER_FIELDS)).toEqual(
      filtersFromFields({ status: ['todo', 'done'], priority: ['urgent', 'low'] }),
    );
    expect(fromStoredFilters({}, TEAM_FILTER_FIELDS)).toEqual(EMPTY_FILTERS);
  });

  it('read an MVP view as match all with is any of, so it shows what it showed', () => {
    const mvp = {
      status: ['todo' as const, 'in_progress' as const],
      priority: ['urgent' as const],
      label_ids: [BUG],
      assignee_ids: [null, ANA],
      project_ids: [WEB],
    };
    expect(fromStoredFilters(mvp, TEAM_FILTER_FIELDS)).toEqual(all);
    expect(fromStoredFilters({ label_ids: [], status: [] }, TEAM_FILTER_FIELDS)).toEqual(EMPTY_FILTERS);
  });

  it('keep only the fields the scope’s page honours', () => {
    const stored = toStoredFilters(all);
    expect(filterValues(fromStoredFilters(stored, PROJECT_FILTER_FIELDS), 'project')).toEqual([]);
    expect(filterValues(fromStoredFilters(stored, MY_ISSUES_FILTER_FIELDS), 'assignee')).toEqual([]);
    expect(filterValues(fromStoredFilters(stored, MY_ISSUES_FILTER_FIELDS), 'project')).toEqual([WEB]);
    expect(filterFieldsOf('project')).toBe(PROJECT_FILTER_FIELDS);
    expect(filterFieldsOf('team')).toBe(TEAM_FILTER_FIELDS);
    expect(filterFieldsOf('my_issues')).toBe(MY_ISSUES_FILTER_FIELDS);
  });
});

describe('the filter fields of the issue pages', () => {
  // A field a page leaves out is dropped from a view and from the address, and "Update view" erases it from the view.
  it('are all of them, but those the page itself already decides', () => {
    const without = (...left: string[]) => ISSUE_FILTER_FIELDS.filter((field) => !left.includes(field)).sort();
    expect([...PROJECT_FILTER_FIELDS].sort()).toEqual(without('project', 'team'));
    expect([...TEAM_FILTER_FIELDS].sort()).toEqual(without('team'));
    expect([...MY_ISSUES_FILTER_FIELDS].sort()).toEqual(without('assignee'));
    expect([...CYCLE_PAGE_FILTER_FIELDS].sort()).toEqual(without('team', 'cycle'));
  });

  it('keep the SLA condition of a stored view', () => {
    const stored: IssueFilters = {
      version: 3,
      match: 'all',
      conditions: [{ field: 'sla', op: 'is_any_of', values: ['breached'] }],
    };
    for (const scope of ['project', 'team', 'my_issues'] as const) {
      expect(fromStoredFilters(stored, filterFieldsOf(scope))).toEqual(stored);
    }
  });
});

describe('isChanged', () => {
  const view = { scope: 'team' as const, layout: 'list' as const, filters: toStoredFilters(all) };

  it('is false for the stored filters and layout, whatever the order they are given in', () => {
    expect(isChanged(view, fromStoredFilters(view.filters, TEAM_FILTER_FIELDS), 'list')).toBe(false);
  });

  it('is false for an MVP view that shows the same filters', () => {
    const mvp = { scope: 'team' as const, layout: 'list' as const, filters: { status: ['todo' as const] } };
    expect(isChanged(mvp, filtersFromFields({ status: ['todo'] }), 'list')).toBe(false);
    expect(isChanged(mvp, filtersFromFields({ status: ['done'] }), 'list')).toBe(true);
  });

  it('is true for another value, a cleared field or another layout', () => {
    expect(isChanged(view, filtersFromFields({ status: ['todo'] }), 'list')).toBe(true);
    expect(isChanged(view, EMPTY_FILTERS, 'list')).toBe(true);
    expect(isChanged(view, fromStoredFilters(view.filters, TEAM_FILTER_FIELDS), 'board')).toBe(true);
  });
});

describe('targetOf', () => {
  it('names the project or the team of the view, and nothing for My issues', () => {
    expect(targetOf({ scope: 'project', project_id: WEB, team_id: null })).toEqual({
      scope: 'project',
      projectId: WEB,
    });
    expect(targetOf({ scope: 'team', project_id: null, team_id: ANA })).toEqual({ scope: 'team', teamId: ANA });
    expect(targetOf({ scope: 'my_issues', project_id: null, team_id: null })).toEqual({ scope: 'my_issues' });
    expect(targetOf({ scope: 'project', project_id: null, team_id: null })).toBeNull();
  });
});

describe('viewNameMessage', () => {
  it('asks for a name, and refuses one over 80 characters after trimming', () => {
    expect(viewNameMessage('')).toBe('Name the view.');
    expect(viewNameMessage('   ')).toBe('Name the view.');
    expect(viewNameMessage('Urgent bugs')).toBeUndefined();
    expect(viewNameMessage(` ${'x'.repeat(80)} `)).toBeUndefined();
    expect(viewNameMessage('x'.repeat(81))).toBe('Use 80 characters or fewer.');
    // Counted in code points, as the server does: 80 emoji are fine, 81 are not.
    expect(viewNameMessage('😀'.repeat(80))).toBeUndefined();
    expect(viewNameMessage('😀'.repeat(81))).toBe('Use 80 characters or fewer.');
  });
});

describe('the name of a copy', () => {
  it('says it is one, and still fits', () => {
    expect(copyName('Urgent bugs')).toBe('Urgent bugs (copy)');
    expect([...copyName('🐞'.repeat(80))]).toHaveLength(80);
    expect(viewNameMessage(copyName('a'.repeat(80)))).toBeUndefined();
  });
});
