import { describe, expect, it } from 'vitest';
import {
  clearFilterField,
  EMPTY_FILTERS,
  type FilterableIssue,
  filterCount,
  filtersKey,
  isFiltering,
  matchesFilters,
  NO_ASSIGNEE,
  parseFilters,
  sameFilters,
  setFilterValues,
  toggleFilterValue,
  writeFilters,
} from './model';

const ANA = '00000000-0000-4000-8000-0000000000a1';
const BEN = '00000000-0000-4000-8000-0000000000b2';
const BUG = '00000000-0000-4000-8000-0000000000c3';
const UI = '00000000-0000-4000-8000-0000000000d4';
const WEB = '00000000-0000-4000-8000-0000000000e5';
const API = '00000000-0000-4000-8000-0000000000f6';

const issue = (extra: Partial<FilterableIssue> = {}): FilterableIssue => ({
  status: 'todo',
  priority: 'high',
  assignee_id: ANA,
  project_id: WEB,
  ...extra,
});

const noLabels = () => [] as string[];

describe('matchesFilters', () => {
  it('keeps everything when no filter is set', () => {
    expect(matchesFilters(issue(), EMPTY_FILTERS, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: null }), EMPTY_FILTERS, noLabels)).toBe(true);
  });

  it('is OR within a field', () => {
    const filters = { ...EMPTY_FILTERS, status: ['todo', 'done'] as const };
    expect(matchesFilters(issue({ status: 'todo' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'done' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'backlog' }), filters, noLabels)).toBe(false);
  });

  it('is AND across fields', () => {
    const filters = { ...EMPTY_FILTERS, status: ['todo'] as const, priority: ['urgent'] as const };
    expect(matchesFilters(issue({ status: 'todo', priority: 'urgent' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'todo', priority: 'high' }), filters, noLabels)).toBe(false);
    expect(matchesFilters(issue({ status: 'done', priority: 'urgent' }), filters, noLabels)).toBe(false);
  });

  it('matches an assignee, and the unassigned issues by the "none" value', () => {
    const ana = { ...EMPTY_FILTERS, assignee: [ANA] };
    expect(matchesFilters(issue(), ana, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: BEN }), ana, noLabels)).toBe(false);
    expect(matchesFilters(issue({ assignee_id: null }), ana, noLabels)).toBe(false);

    const unassigned = { ...EMPTY_FILTERS, assignee: [NO_ASSIGNEE] };
    expect(matchesFilters(issue({ assignee_id: null }), unassigned, noLabels)).toBe(true);
    expect(matchesFilters(issue(), unassigned, noLabels)).toBe(false);

    const both = { ...EMPTY_FILTERS, assignee: [ANA, NO_ASSIGNEE] };
    expect(matchesFilters(issue({ assignee_id: null }), both, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: BEN }), both, noLabels)).toBe(false);
  });

  it('matches a project', () => {
    const filters = { ...EMPTY_FILTERS, project: [API] };
    expect(matchesFilters(issue({ project_id: API }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ project_id: WEB }), filters, noLabels)).toBe(false);
  });

  it('matches an issue that has any of the selected labels', () => {
    const filters = { ...EMPTY_FILTERS, label: [BUG, UI] };
    expect(matchesFilters(issue(), filters, () => [BUG])).toBe(true);
    expect(matchesFilters(issue(), filters, () => [UI, 'other'])).toBe(true);
    expect(matchesFilters(issue(), filters, () => ['other'])).toBe(false);
    expect(matchesFilters(issue(), filters, noLabels)).toBe(false);
  });

  it('reads labels only when a label filter is set and the other fields kept the issue', () => {
    const labels = (): string[] => {
      throw new Error('labels read');
    };
    expect(matchesFilters(issue(), { ...EMPTY_FILTERS, status: ['todo'] }, labels)).toBe(true);
    expect(
      matchesFilters(issue({ status: 'done' }), { ...EMPTY_FILTERS, status: ['todo'], label: [BUG] }, labels),
    ).toBe(false);
  });
});

describe('counting and comparing', () => {
  it('counts the selected values across fields', () => {
    expect(filterCount(EMPTY_FILTERS)).toBe(0);
    expect(filterCount({ ...EMPTY_FILTERS, status: ['todo', 'done'], label: [BUG] })).toBe(3);
  });

  it('knows whether anything is set', () => {
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, project: [WEB] })).toBe(true);
  });

  it('gives the same key to the same filters and another to different ones', () => {
    const a = { ...EMPTY_FILTERS, status: ['todo'] as const };
    expect(filtersKey(a)).toBe(filtersKey({ ...EMPTY_FILTERS, status: ['todo'] }));
    expect(filtersKey(a)).not.toBe(filtersKey({ ...EMPTY_FILTERS, priority: ['urgent'] }));
    expect(sameFilters(a, { ...EMPTY_FILTERS, status: ['todo'] })).toBe(true);
    expect(sameFilters(a, EMPTY_FILTERS)).toBe(false);
  });
});

describe('the URL', () => {
  it('writes a plain address when nothing is filtered', () => {
    expect(writeFilters('', EMPTY_FILTERS).toString()).toBe('');
  });

  it('round-trips every field', () => {
    const filters = {
      status: ['todo', 'in_progress'],
      priority: ['urgent', 'low'],
      label: [BUG, UI],
      assignee: [ANA, NO_ASSIGNEE],
      project: [WEB],
    } as const;
    const query = writeFilters('', filters).toString();
    expect(parseFilters(new URLSearchParams(query))).toEqual(filters);
  });

  it('round-trips through a full address, as a reload does', () => {
    const filters = setFilterValues(setFilterValues(EMPTY_FILTERS, 'status', ['done', 'todo']), 'label', [UI, BUG]);
    const address = `/acme/project/WEB?${writeFilters('', filters)}`;
    expect(parseFilters(new URL(address, 'http://localhost').searchParams)).toEqual(filters);
  });

  it('keeps other parameters and replaces the filter ones', () => {
    const params = writeFilters('first-run=&status=done&x=1', { ...EMPTY_FILTERS, status: ['todo'] });
    expect(params.get('x')).toBe('1');
    expect(params.has('first-run')).toBe(true);
    expect(params.get('status')).toBe('todo');
  });

  it('removes a parameter when its field is emptied', () => {
    expect(writeFilters('status=todo&x=1', EMPTY_FILTERS).toString()).toBe('x=1');
  });

  it('reads repeated parameters and comma lists the same', () => {
    expect(parseFilters(new URLSearchParams('status=todo&status=done')).status).toEqual(['todo', 'done']);
    expect(parseFilters(new URLSearchParams('status=todo,done')).status).toEqual(['todo', 'done']);
  });

  it('puts statuses and priorities in their own order and drops repeats', () => {
    expect(parseFilters(new URLSearchParams('status=done,backlog,done&priority=low,urgent')).status).toEqual([
      'backlog',
      'done',
    ]);
    expect(parseFilters(new URLSearchParams('priority=low,urgent')).priority).toEqual(['urgent', 'low']);
  });

  it('drops values it does not know and keeps the rest', () => {
    const filters = parseFilters(
      new URLSearchParams(`status=todo,nonsense&priority=huge&label=not-an-id,${BUG}&assignee=${ANA},me,none&project=`),
    );
    expect(filters).toEqual({
      status: ['todo'],
      priority: [],
      label: [BUG],
      assignee: [ANA, NO_ASSIGNEE],
      project: [],
    });
  });

  it('reads only the fields a page honours', () => {
    const query = `status=todo&assignee=${ANA}&project=${WEB}`;
    expect(parseFilters(new URLSearchParams(query), ['status', 'priority', 'label'])).toEqual({
      ...EMPTY_FILTERS,
      status: ['todo'],
    });
  });
});

describe('changing filters', () => {
  it('adds a value, then removes it when toggled again', () => {
    const one = toggleFilterValue(EMPTY_FILTERS, 'status', 'todo');
    expect(one.status).toEqual(['todo']);
    const two = toggleFilterValue(one, 'status', 'backlog');
    expect(two.status).toEqual(['backlog', 'todo']);
    expect(toggleFilterValue(two, 'status', 'todo').status).toEqual(['backlog']);
    expect(toggleFilterValue(toggleFilterValue(EMPTY_FILTERS, 'label', BUG), 'label', BUG)).toEqual(EMPTY_FILTERS);
  });

  it('does not touch the other fields', () => {
    const filters = { ...EMPTY_FILTERS, priority: ['urgent'] as const };
    expect(toggleFilterValue(filters, 'status', 'todo').priority).toEqual(['urgent']);
  });

  it('empties one field', () => {
    const filters = { ...EMPTY_FILTERS, status: ['todo'] as const, priority: ['urgent'] as const };
    expect(clearFilterField(filters, 'status')).toEqual({ ...EMPTY_FILTERS, priority: ['urgent'] });
  });

  it('returns the same object when the field is already empty', () => {
    const filters = { ...EMPTY_FILTERS, priority: ['urgent'] as const };
    expect(clearFilterField(filters, 'status')).toBe(filters);
  });
});
