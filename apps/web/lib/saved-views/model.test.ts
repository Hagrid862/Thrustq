import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, type IssueFilters, NO_ASSIGNEE } from '../filters/model';
import {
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

const all: IssueFilters = {
  status: ['todo', 'in_progress'],
  priority: ['urgent'],
  label: [BUG],
  assignee: [NO_ASSIGNEE, ANA],
  project: [WEB],
};

describe('filters of a saved view', () => {
  it('are stored with the data model’s keys, leaving out empty fields, and Unassigned as null', () => {
    expect(toStoredFilters(EMPTY_FILTERS)).toEqual({});
    expect(toStoredFilters(all)).toEqual({
      status: ['todo', 'in_progress'],
      priority: ['urgent'],
      label_ids: [BUG],
      assignee_ids: [null, ANA],
      project_ids: [WEB],
    });
  });

  it('come back as the page’s filters, in canonical order', () => {
    expect(fromStoredFilters(toStoredFilters(all), TEAM_FILTER_FIELDS)).toEqual(all);
    expect(
      fromStoredFilters({ status: ['done', 'todo'], priority: ['low', 'urgent'] }, TEAM_FILTER_FIELDS),
    ).toMatchObject({ status: ['todo', 'done'], priority: ['urgent', 'low'] });
    expect(fromStoredFilters({}, TEAM_FILTER_FIELDS)).toEqual(EMPTY_FILTERS);
  });

  it('keep only the fields the scope’s page honours', () => {
    const stored = toStoredFilters(all);
    expect(fromStoredFilters(stored, PROJECT_FILTER_FIELDS).project).toEqual([]);
    expect(fromStoredFilters(stored, MY_ISSUES_FILTER_FIELDS).assignee).toEqual([]);
    expect(fromStoredFilters(stored, MY_ISSUES_FILTER_FIELDS).project).toEqual([WEB]);
    expect(filterFieldsOf('project')).toBe(PROJECT_FILTER_FIELDS);
    expect(filterFieldsOf('team')).toBe(TEAM_FILTER_FIELDS);
    expect(filterFieldsOf('my_issues')).toBe(MY_ISSUES_FILTER_FIELDS);
  });
});

describe('isChanged', () => {
  const view = { scope: 'team' as const, layout: 'list' as const, filters: toStoredFilters(all) };

  it('is false for the stored filters and layout, whatever the order they are given in', () => {
    expect(isChanged(view, fromStoredFilters(view.filters, TEAM_FILTER_FIELDS), 'list')).toBe(false);
  });

  it('is true for another value, a cleared field or another layout', () => {
    expect(isChanged(view, { ...all, status: ['todo'] }, 'list')).toBe(true);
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
