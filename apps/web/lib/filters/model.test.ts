import type { IssueFilterCondition } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import {
  clearFilterField,
  EMPTY_FILTERS,
  type FilterableIssue,
  filterCount,
  filtersFromFields,
  filtersKey,
  filterValues,
  isFiltering,
  matchesFilters,
  NO_ASSIGNEE,
  parseFilters,
  restrictFilters,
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
const params = (query: string) => new URLSearchParams(query);
const v2 = (match: 'all' | 'any', ...conditions: IssueFilterCondition[]) => ({
  version: 2 as const,
  match,
  conditions,
});

describe('matchesFilters', () => {
  it('keeps everything when no filter is set', () => {
    expect(matchesFilters(issue(), EMPTY_FILTERS, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: null }), EMPTY_FILTERS, noLabels)).toBe(true);
  });

  it('is OR within a field', () => {
    const filters = filtersFromFields({ status: ['todo', 'done'] });
    expect(matchesFilters(issue({ status: 'todo' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'done' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'backlog' }), filters, noLabels)).toBe(false);
  });

  it('is AND across fields', () => {
    const filters = filtersFromFields({ status: ['todo'], priority: ['urgent'] });
    expect(matchesFilters(issue({ status: 'todo', priority: 'urgent' }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'todo', priority: 'high' }), filters, noLabels)).toBe(false);
    expect(matchesFilters(issue({ status: 'done', priority: 'urgent' }), filters, noLabels)).toBe(false);
  });

  it('matches an assignee, and the unassigned issues by the "none" value', () => {
    const ana = filtersFromFields({ assignee: [ANA] });
    expect(matchesFilters(issue(), ana, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: BEN }), ana, noLabels)).toBe(false);
    expect(matchesFilters(issue({ assignee_id: null }), ana, noLabels)).toBe(false);

    const unassigned = filtersFromFields({ assignee: [NO_ASSIGNEE] });
    expect(matchesFilters(issue({ assignee_id: null }), unassigned, noLabels)).toBe(true);
    expect(matchesFilters(issue(), unassigned, noLabels)).toBe(false);

    const both = filtersFromFields({ assignee: [ANA, NO_ASSIGNEE] });
    expect(matchesFilters(issue({ assignee_id: null }), both, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: BEN }), both, noLabels)).toBe(false);
  });

  it('matches a project', () => {
    const filters = filtersFromFields({ project: [API] });
    expect(matchesFilters(issue({ project_id: API }), filters, noLabels)).toBe(true);
    expect(matchesFilters(issue({ project_id: WEB }), filters, noLabels)).toBe(false);
  });

  it('matches an issue that has any of the selected labels', () => {
    const filters = filtersFromFields({ label: [BUG, UI] });
    expect(matchesFilters(issue(), filters, () => [BUG])).toBe(true);
    expect(matchesFilters(issue(), filters, () => [UI, 'other'])).toBe(true);
    expect(matchesFilters(issue(), filters, () => ['other'])).toBe(false);
    expect(matchesFilters(issue(), filters, noLabels)).toBe(false);
  });

  it('reads labels only when a label filter is set and the other fields kept the issue', () => {
    const labels = (): string[] => {
      throw new Error('labels read');
    };
    expect(matchesFilters(issue(), filtersFromFields({ status: ['todo'] }), labels)).toBe(true);
    expect(
      matchesFilters(issue({ status: 'done' }), filtersFromFields({ status: ['todo'], label: [BUG] }), labels),
    ).toBe(false);
  });
});

describe('counting and comparing', () => {
  it('counts the selected values across fields', () => {
    expect(filterCount(EMPTY_FILTERS)).toBe(0);
    expect(filterCount(filtersFromFields({ status: ['todo', 'done'], label: [BUG] }))).toBe(3);
  });

  it('knows whether anything is set', () => {
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(isFiltering(filtersFromFields({ project: [WEB] }))).toBe(true);
  });

  it('gives the same key to the same filters and another to different ones', () => {
    const a = filtersFromFields({ status: ['todo'] });
    expect(filtersKey(a)).toBe(filtersKey(filtersFromFields({ status: ['todo'] })));
    expect(filtersKey(a)).not.toBe(filtersKey(filtersFromFields({ priority: ['urgent'] })));
    expect(sameFilters(a, filtersFromFields({ status: ['todo'] }))).toBe(true);
    expect(sameFilters(a, EMPTY_FILTERS)).toBe(false);
  });
});

describe('the v2 filters', () => {
  const notDone: IssueFilterCondition = { field: 'status', op: 'is_none_of', values: ['done'] };
  const urgent: IssueFilterCondition = { field: 'priority', op: 'is_any_of', values: ['urgent'] };

  it('matches all or any of the conditions', () => {
    expect(matchesFilters(issue({ priority: 'low' }), v2('all', notDone, urgent), noLabels)).toBe(false);
    expect(matchesFilters(issue({ priority: 'low' }), v2('any', notDone, urgent), noLabels)).toBe(true);
    expect(matchesFilters(issue({ status: 'done', priority: 'low' }), v2('any', notDone, urgent), noLabels)).toBe(
      false,
    );
  });

  it('counts a condition with no values as one', () => {
    expect(filterCount(v2('all', { field: 'label', op: 'is_empty' }, notDone))).toBe(2);
    expect(isFiltering(v2('all', { field: 'label', op: 'is_empty' }))).toBe(true);
  });

  it('keeps match and operator in the key', () => {
    const keys = [v2('all', notDone, urgent), v2('any', notDone, urgent), v2('all', urgent)].map(filtersKey);
    expect(new Set(keys).size).toBe(3);
  });

  it('shows the panel the is-any-of values of a field, and Unassigned as none', () => {
    const filters = v2(
      'all',
      { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
      { field: 'status', op: 'is_none_of', values: ['done'] },
    );
    expect(filterValues(filters, 'assignee')).toEqual([NO_ASSIGNEE, ANA]);
    expect(filterValues(filters, 'status')).toEqual([]);
  });
});

describe('the URL', () => {
  it('writes a plain address when nothing is filtered', () => {
    expect(writeFilters('', EMPTY_FILTERS).toString()).toBe('');
  });

  it('writes an is-any-of as the field’s own parameter, the rest as f, and match=any only when it applies', () => {
    const filters = v2(
      'all',
      { field: 'status', op: 'is_any_of', values: ['todo', 'done'] },
      { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
      { field: 'label', op: 'is_none_of', values: [BUG] },
      { field: 'project', op: 'is_empty' },
    );
    const written = writeFilters('', filters);
    expect(written.get('status')).toBe('todo,done');
    expect(written.get('assignee')).toBe(`none,${ANA}`);
    expect(written.getAll('f')).toEqual([`label:nin:${BUG}`, 'project:empty']);
    expect(written.has('match')).toBe(false);
    expect(writeFilters('', v2('any', ...filters.conditions)).get('match')).toBe('any');
  });

  it('writes a second is-any-of of a field as an f, and reads it back', () => {
    const filters = v2(
      'all',
      { field: 'status', op: 'is_any_of', values: ['todo', 'done'] },
      { field: 'status', op: 'is_any_of', values: ['done', 'canceled'] },
    );
    const written = writeFilters('', filters);
    expect(written.getAll('status')).toEqual(['todo,done']);
    expect(written.getAll('f')).toEqual(['status:in:done,canceled']);
    expect(parseFilters(written)).toEqual(filters);
  });

  it('round-trips every field and operator', () => {
    const filters = v2(
      'any',
      { field: 'status', op: 'is_any_of', values: ['todo', 'in_progress'] },
      { field: 'priority', op: 'is_none_of', values: ['urgent', 'low'] },
      { field: 'label', op: 'is_none_of', values: [BUG, UI] },
      { field: 'label', op: 'is_not_empty' },
      { field: 'assignee', op: 'is_any_of', values: [ANA, null] },
      { field: 'assignee', op: 'is_empty' },
      { field: 'project', op: 'is_any_of', values: [WEB] },
    );
    const query = writeFilters('', filters).toString();
    expect(parseFilters(params(query))).toEqual(filters);
  });

  it('round-trips through a full address, as a reload does', () => {
    const filters = setFilterValues(setFilterValues(EMPTY_FILTERS, 'status', ['done', 'todo']), 'label', [UI, BUG]);
    const address = `/acme/project/WEB?${writeFilters('', filters)}`;
    expect(parseFilters(new URL(address, 'http://localhost').searchParams)).toEqual(filters);
  });

  it('keeps other parameters and replaces every filter parameter, the MVP ones too', () => {
    const written = writeFilters(
      'first-run=&status=done&x=1&f=label:empty&match=any',
      filtersFromFields({ status: ['todo'] }),
    );
    expect(written.get('x')).toBe('1');
    expect(written.has('first-run')).toBe(true);
    expect(written.getAll('status')).toEqual(['todo']);
    expect(written.has('f')).toBe(false);
    expect(written.has('match')).toBe(false);
  });

  it('removes the parameters when the filters are emptied', () => {
    expect(writeFilters('status=todo&f=label:empty&match=any&x=1', EMPTY_FILTERS).toString()).toBe('x=1');
  });

  it('reads an MVP address as match all with is any of', () => {
    expect(parseFilters(params('status=todo&status=done'))).toEqual(filtersFromFields({ status: ['todo', 'done'] }));
    expect(parseFilters(params('status=todo,done'))).toEqual(filtersFromFields({ status: ['todo', 'done'] }));
    expect(parseFilters(params(`status=todo&priority=urgent&assignee=${ANA},none`))).toEqual(
      v2(
        'all',
        { field: 'status', op: 'is_any_of', values: ['todo'] },
        { field: 'priority', op: 'is_any_of', values: ['urgent'] },
        { field: 'assignee', op: 'is_any_of', values: [ANA, null] },
      ),
    );
  });

  it('puts statuses and priorities in their own order and drops repeats', () => {
    expect(filterValues(parseFilters(params('status=done,backlog,done&priority=low,urgent')), 'status')).toEqual([
      'backlog',
      'done',
    ]);
    expect(filterValues(parseFilters(params('priority=low,urgent')), 'priority')).toEqual(['urgent', 'low']);
    expect(filterValues(parseFilters(params('f=status:in:done,backlog,done')), 'status')).toEqual(['backlog', 'done']);
  });

  it('drops values it does not know and keeps the rest', () => {
    const filters = parseFilters(
      params(`status=todo,nonsense&priority=huge&label=not-an-id,${BUG}&assignee=${ANA},me,none&project=`),
    );
    expect(filters).toEqual(
      v2(
        'all',
        { field: 'status', op: 'is_any_of', values: ['todo'] },
        { field: 'label', op: 'is_any_of', values: [BUG] },
        { field: 'assignee', op: 'is_any_of', values: [ANA, null] },
      ),
    );
  });

  it('drops a v2 condition it can not read, and keeps the others', () => {
    const filters = parseFilters(
      params(
        `f=nope:in:x&f=status:wat:todo&f=status:in:nonsense&f=status&f=priority:nin:urgent&f=label:empty&match=maybe`,
      ),
    );
    expect(filters).toEqual(
      v2('all', { field: 'priority', op: 'is_none_of', values: ['urgent'] }, { field: 'label', op: 'is_empty' }),
    );
  });

  it('reads only the fields a page honours', () => {
    const query = `status=todo&assignee=${ANA}&project=${WEB}&f=project:nin:${API}&f=assignee:empty`;
    expect(parseFilters(params(query), ['status', 'priority', 'label'])).toEqual(
      filtersFromFields({ status: ['todo'] }),
    );
  });

  it('keeps every condition under match any, where dropping one would narrow the result', () => {
    const query = `status=done&assignee=${ANA}&match=any`;
    const filters = parseFilters(params(query), ['status', 'priority', 'label']);
    expect(filters).toEqual(
      v2(
        'any',
        { field: 'status', op: 'is_any_of', values: ['done'] },
        { field: 'assignee', op: 'is_any_of', values: [ANA] },
      ),
    );
    // My Todo issue is Ana's, so it stays, as on a page that has the assignee filter.
    expect(matchesFilters(issue({ status: 'todo' }), filters, noLabels)).toBe(true);
  });

  it('restricts match all filters to fields, and leaves match any alone', () => {
    const conditions: IssueFilterCondition[] = [
      { field: 'project', op: 'is_empty' },
      { field: 'label', op: 'is_empty' },
    ];
    expect(restrictFilters(v2('all', ...conditions), ['label'])).toEqual(v2('all', { field: 'label', op: 'is_empty' }));
    expect(restrictFilters(v2('any', ...conditions), ['label'])).toEqual(v2('any', ...[...conditions].reverse()));
  });
});

describe('changing filters', () => {
  it('adds a value, then removes it when toggled again', () => {
    const one = toggleFilterValue(EMPTY_FILTERS, 'status', 'todo');
    expect(filterValues(one, 'status')).toEqual(['todo']);
    const two = toggleFilterValue(one, 'status', 'backlog');
    expect(filterValues(two, 'status')).toEqual(['backlog', 'todo']);
    expect(filterValues(toggleFilterValue(two, 'status', 'todo'), 'status')).toEqual(['backlog']);
    expect(toggleFilterValue(toggleFilterValue(EMPTY_FILTERS, 'label', BUG), 'label', BUG)).toEqual(EMPTY_FILTERS);
  });

  it('does not touch the other fields, and adds a new field in the panel order', () => {
    const filters = filtersFromFields({ priority: ['urgent'], project: [WEB] });
    const next = toggleFilterValue(filters, 'status', 'todo');
    expect(next.conditions.map((condition) => condition.field)).toEqual(['status', 'priority', 'project']);
    expect(filterValues(next, 'priority')).toEqual(['urgent']);
    const label = toggleFilterValue(next, 'label', BUG);
    expect(label.conditions.map((condition) => condition.field)).toEqual(['status', 'priority', 'label', 'project']);
  });

  it('leaves the conditions of other operators alone when the panel changes a field', () => {
    const none: IssueFilterCondition = { field: 'status', op: 'is_none_of', values: ['done'] };
    const next = toggleFilterValue(v2('all', none), 'status', 'todo');
    expect(next.conditions).toContainEqual(none);
    expect(filterValues(next, 'status')).toEqual(['todo']);
    expect(filterValues(toggleFilterValue(next, 'status', 'todo'), 'status')).toEqual([]);
    expect(toggleFilterValue(next, 'status', 'todo').conditions).toEqual([none]);
  });

  it('empties one field, every condition of it', () => {
    const filters = v2(
      'all',
      { field: 'status', op: 'is_any_of', values: ['todo'] },
      { field: 'status', op: 'is_none_of', values: ['done'] },
      { field: 'priority', op: 'is_any_of', values: ['urgent'] },
    );
    expect(clearFilterField(filters, 'status')).toEqual(filtersFromFields({ priority: ['urgent'] }));
  });

  it('returns the same object when the field is already empty', () => {
    const filters = filtersFromFields({ priority: ['urgent'] });
    expect(clearFilterField(filters, 'status')).toBe(filters);
  });

  it('keeps match any when a condition is removed and two remain', () => {
    const filters = v2(
      'any',
      { field: 'status', op: 'is_any_of', values: ['todo'] },
      { field: 'priority', op: 'is_any_of', values: ['urgent'] },
      { field: 'label', op: 'is_empty' },
    );
    expect(clearFilterField(filters, 'label').match).toBe('any');
    expect(clearFilterField(clearFilterField(filters, 'label'), 'priority').match).toBe('all');
  });
});
