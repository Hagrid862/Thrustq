import type { IssueFilterCondition } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import {
  clearFilterField,
  EMPTY_FILTERS,
  type FilterableIssue,
  filterCount,
  filterOperator,
  filterRange,
  filtersFromFields,
  filtersKey,
  filterValues,
  isFiltering,
  matchesFilters,
  NO_ASSIGNEE,
  NO_LABEL,
  parseFilters,
  restrictFilters,
  sameFilters,
  setFilterGroups,
  setFilterMatch,
  setFilterOperator,
  setFilterRange,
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
  creator_id: ANA,
  due_date: null,
  cycle_id: null,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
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
  it('counts the filtered fields, however many values each has', () => {
    expect(filterCount(EMPTY_FILTERS)).toBe(0);
    expect(filterCount(filtersFromFields({ status: ['todo', 'done'], label: [BUG] }))).toBe(2);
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

  it('shows the panel the values of a field’s first condition, and Unassigned as none', () => {
    const filters = v2(
      'all',
      { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
      { field: 'status', op: 'is_none_of', values: ['done'] },
      { field: 'project', op: 'is_empty' },
    );
    expect(filterValues(filters, 'assignee')).toEqual([NO_ASSIGNEE, ANA]);
    expect(filterOperator(filters, 'assignee')).toBe('is');
    expect(filterValues(filters, 'status')).toEqual(['done']);
    expect(filterOperator(filters, 'status')).toBe('is_not');
    // A project is always set: "is empty" has no row to check, so it keeps its chip and the panel shows nothing.
    expect(filterValues(filters, 'project')).toEqual([]);
    expect(filterOperator(filters, 'project')).toBeUndefined();
  });

  it('reads "is empty" of a label or an assignee as the none row, "is not empty" as not none', () => {
    const filters = v2('all', { field: 'label', op: 'is_empty' }, { field: 'assignee', op: 'is_not_empty' });
    expect(filterValues(filters, 'label')).toEqual([NO_LABEL]);
    expect(filterOperator(filters, 'label')).toBe('is');
    expect(filterValues(filters, 'assignee')).toEqual([NO_ASSIGNEE]);
    expect(filterOperator(filters, 'assignee')).toBe('is_not');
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

  it('leaves the field’s other conditions alone when the panel changes its section', () => {
    // A link can carry two conditions of one field. The panel edits the first, "is any of", and the other keeps its chip.
    const none: IssueFilterCondition = { field: 'status', op: 'is_none_of', values: ['done'] };
    const any: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['backlog'] };
    const next = toggleFilterValue(v2('all', any, none), 'status', 'todo');
    expect(next.conditions).toContainEqual(none);
    expect(filterValues(next, 'status')).toEqual(['backlog', 'todo']);
    expect(
      filterValues(toggleFilterValue(toggleFilterValue(next, 'status', 'todo'), 'status', 'backlog'), 'status'),
    ).toEqual(['done']);
    expect(toggleFilterValue(toggleFilterValue(next, 'status', 'todo'), 'status', 'backlog').conditions).toEqual([
      none,
    ]);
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
    // With one condition left `any` and `all` filter the same, and the switch stays where the person put it.
    expect(clearFilterField(clearFilterField(filters, 'label'), 'priority').match).toBe('any');
    expect(filtersKey(clearFilterField(clearFilterField(filters, 'label'), 'priority'))).toBe(
      filtersKey(filtersFromFields({ status: ['todo'] })),
    );
  });
});

describe('"is not" and "No label" in the panel', () => {
  it('keeps the operator of a section when a value is toggled', () => {
    const notDone = setFilterValues(EMPTY_FILTERS, 'status', ['done'], 'is_not');
    expect(notDone.conditions).toEqual([{ field: 'status', op: 'is_none_of', values: ['done'] }]);
    const more = toggleFilterValue(notDone, 'status', 'canceled');
    expect(more.conditions).toEqual([{ field: 'status', op: 'is_none_of', values: ['done', 'canceled'] }]);
    // An "is any of" in "is not" mode is a new section: the operator argument is what it starts as.
    expect(toggleFilterValue(EMPTY_FILTERS, 'status', 'todo', 'is_not').conditions).toEqual([
      { field: 'status', op: 'is_none_of', values: ['todo'] },
    ]);
  });

  it('turns a section to "is not" and back, keeping its values', () => {
    const is = filtersFromFields({ label: [BUG, UI] });
    const not = setFilterOperator(is, 'label', 'is_not');
    expect(not.conditions).toEqual([{ field: 'label', op: 'is_none_of', values: [BUG, UI] }]);
    expect(setFilterOperator(not, 'label', 'is')).toEqual(is);
    expect(setFilterOperator(is, 'label', 'is')).toBe(is);
  });

  it('has nothing to turn while a section has no value', () => {
    expect(setFilterOperator(EMPTY_FILTERS, 'status', 'is_not')).toBe(EMPTY_FILTERS);
  });

  it('turns "Unassigned" to "is not": an issue with an assignee', () => {
    const not = setFilterOperator(filtersFromFields({ assignee: [NO_ASSIGNEE] }), 'assignee', 'is_not');
    expect(not.conditions).toEqual([{ field: 'assignee', op: 'is_none_of', values: [null] }]);
    expect(matchesFilters(issue({ assignee_id: ANA }), not, noLabels)).toBe(true);
    expect(matchesFilters(issue({ assignee_id: null }), not, noLabels)).toBe(false);
  });

  it('makes "No label" the condition is empty, "is not No label" is not empty', () => {
    const none = toggleFilterValue(EMPTY_FILTERS, 'label', NO_LABEL);
    expect(none.conditions).toEqual([{ field: 'label', op: 'is_empty' }]);
    expect(filterValues(none, 'label')).toEqual([NO_LABEL]);
    expect(matchesFilters(issue(), none, () => [])).toBe(true);
    expect(matchesFilters(issue(), none, () => [BUG])).toBe(false);
    const not = setFilterOperator(none, 'label', 'is_not');
    expect(not.conditions).toEqual([{ field: 'label', op: 'is_not_empty' }]);
    expect(matchesFilters(issue(), not, () => [BUG])).toBe(true);
    expect(setFilterOperator(not, 'label', 'is')).toEqual(none);
  });

  it('keeps "No label" apart from the labels: checking one unchecks the other', () => {
    const labels = filtersFromFields({ label: [BUG, UI] });
    expect(filterValues(toggleFilterValue(labels, 'label', NO_LABEL), 'label')).toEqual([NO_LABEL]);
    const none = toggleFilterValue(EMPTY_FILTERS, 'label', NO_LABEL);
    expect(filterValues(toggleFilterValue(none, 'label', BUG), 'label')).toEqual([BUG]);
    expect(toggleFilterValue(none, 'label', NO_LABEL)).toEqual(EMPTY_FILTERS);
  });

  it('chooses "match any" or "match all" and keeps it with fewer than two conditions', () => {
    const any = setFilterMatch(EMPTY_FILTERS, 'any');
    expect(any.match).toBe('any');
    expect(toggleFilterValue(any, 'status', 'todo').match).toBe('any');
    expect(setFilterMatch(any, 'any')).toBe(any);
    expect(setFilterMatch(any, 'all')).toEqual(EMPTY_FILTERS);
  });

  it('writes and reads every new control from the address', () => {
    let filters = setFilterMatch(EMPTY_FILTERS, 'any');
    filters = toggleFilterValue(filters, 'status', 'done', 'is_not');
    filters = toggleFilterValue(filters, 'label', NO_LABEL);
    filters = toggleFilterValue(filters, 'assignee', NO_ASSIGNEE, 'is_not');
    filters = toggleFilterValue(filters, 'priority', 'urgent');
    const query = writeFilters('', filters);
    expect(query.get('match')).toBe('any');
    expect(query.get('priority')).toBe('urgent');
    expect(query.getAll('f')).toEqual(['status:nin:done', 'label:empty', 'assignee:nin:none']);
    const back = parseFilters(new URLSearchParams(query.toString()));
    expect(back).toEqual(filters);
    expect(filterOperator(back, 'status')).toBe('is_not');
    expect(filterValues(back, 'label')).toEqual([NO_LABEL]);
    expect(filterOperator(back, 'assignee')).toBe('is_not');
  });

  it('writes the match of a filter with one condition, and reads it back', () => {
    const filters = setFilterMatch(filtersFromFields({ status: ['todo'] }), 'any');
    const query = writeFilters('', filters).toString();
    expect(query).toBe('status=todo&match=any');
    expect(parseFilters(params(query)).match).toBe('any');
    expect(writeFilters('', setFilterMatch(EMPTY_FILTERS, 'any')).toString()).toBe('match=any');
    expect(parseFilters(params('match=any')).match).toBe('any');
  });
});

// #433: the due date, created, updated, creator and cycle fields.
describe('the fields of #433 in the address', () => {
  const CYCLE = '00000000-0000-4000-8000-0000000000a9';

  it('are always an f parameter, so no page parameter of its own can be read as a filter', () => {
    const filters = v2(
      'all',
      { field: 'status', op: 'is_any_of', values: ['todo'] },
      { field: 'creator', op: 'is_any_of', values: [ANA] },
      { field: 'cycle', op: 'is_any_of', values: ['current', CYCLE] },
      { field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] },
      { field: 'created', op: 'is_none_of', values: ['last_7d'] },
      { field: 'updated', op: 'is_any_of', values: ['last_24h'] },
    );
    const written = writeFilters('', filters);
    expect(written.get('status')).toBe('todo');
    expect(written.has('cycle')).toBe(false);
    expect(written.has('created')).toBe(false);
    expect(written.getAll('f')).toEqual([
      `creator:in:${ANA}`,
      `cycle:in:current,${CYCLE}`,
      'due_date:in:overdue,due_this_week',
      'created:nin:last_7d',
      'updated:in:last_24h',
    ]);
    expect(parseFilters(params(written.toString()))).toEqual(filters);
  });

  it('are not read from a parameter of their own', () => {
    expect(parseFilters(params('cycle=current&created=last_7d&due_date=overdue&creator=x')).conditions).toEqual([]);
  });

  it('round-trip "is empty" and "is not empty" of the cycle and the due date', () => {
    const filters = v2('any', { field: 'cycle', op: 'is_empty' }, { field: 'due_date', op: 'is_not_empty' });
    expect(parseFilters(params(writeFilters('', filters).toString()))).toEqual(filters);
  });

  it('drop a value the field does not take, and keep the rest', () => {
    const read = (query: string) => parseFilters(params(query)).conditions;
    expect(read('f=due_date:in:overdue,yesterday')).toEqual([
      { field: 'due_date', op: 'is_any_of', values: ['overdue'] },
    ]);
    expect(read('f=created:in:last_90d')).toEqual([]);
    expect(read('f=cycle:in:none')).toEqual([]);
    expect(read('f=cycle:in:next')).toEqual([]);
    expect(read('f=creator:in:me')).toEqual([]);
    expect(read(`f=creator:in:${ANA}`)).toEqual([{ field: 'creator', op: 'is_any_of', values: [ANA] }]);
  });

  it('are left out on a page that does not honour them', () => {
    const query = writeFilters('', v2('all', { field: 'cycle', op: 'is_any_of', values: ['current'] })).toString();
    expect(parseFilters(params(query), ['status', 'label']).conditions).toEqual([]);
    expect(parseFilters(params(query)).conditions).toHaveLength(1);
  });
});

describe('the panel’s choices for the fields of #433', () => {
  it('"No cycle" and "No due date" stand alone, as "No label" does', () => {
    const none = toggleFilterValue(EMPTY_FILTERS, 'cycle', 'none');
    expect(none.conditions).toEqual([{ field: 'cycle', op: 'is_empty' }]);
    expect(filterValues(none, 'cycle')).toEqual(['none']);
    // Checking a cycle takes "No cycle" off; checking "No cycle" takes the cycles off.
    const current = toggleFilterValue(none, 'cycle', 'current');
    expect(current.conditions).toEqual([{ field: 'cycle', op: 'is_any_of', values: ['current'] }]);
    const both = toggleFilterValue(current, 'cycle', 'upcoming');
    expect(filterValues(both, 'cycle')).toEqual(['current', 'upcoming']);
    expect(toggleFilterValue(both, 'cycle', 'none').conditions).toEqual([{ field: 'cycle', op: 'is_empty' }]);
    expect(
      toggleFilterValue(toggleFilterValue(EMPTY_FILTERS, 'due_date', 'none'), 'due_date', 'none').conditions,
    ).toEqual([]);
    // "Is not" turns them to "is not empty": has a cycle, has a due date.
    expect(setFilterOperator(none, 'cycle', 'is_not').conditions).toEqual([{ field: 'cycle', op: 'is_not_empty' }]);
    expect(filterOperator(setFilterOperator(none, 'cycle', 'is_not'), 'cycle')).toBe('is_not');
  });

  it('created and updated take one window: checking another replaces it, checking it again clears it', () => {
    const week = toggleFilterValue(EMPTY_FILTERS, 'created', 'last_7d');
    expect(filterValues(week, 'created')).toEqual(['last_7d']);
    const day = toggleFilterValue(week, 'created', 'last_24h');
    expect(filterValues(day, 'created')).toEqual(['last_24h']);
    expect(toggleFilterValue(day, 'created', 'last_24h').conditions).toEqual([]);
    // "Is not" is older than the window.
    const older = setFilterOperator(week, 'created', 'is_not');
    expect(older.conditions).toEqual([{ field: 'created', op: 'is_none_of', values: ['last_7d'] }]);
  });

  it('several due dates and several cycles are any of them, in the field’s order', () => {
    const due = toggleFilterValue(toggleFilterValue(EMPTY_FILTERS, 'due_date', 'due_this_week'), 'due_date', 'overdue');
    expect(due.conditions).toEqual([{ field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] }]);
    const cycles = setFilterValues(EMPTY_FILTERS, 'cycle', [
      '00000000-0000-4000-8000-0000000000a9',
      'upcoming',
      'current',
    ]);
    expect(cycles.conditions).toEqual([
      { field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming', '00000000-0000-4000-8000-0000000000a9'] },
    ]);
  });

  it('count a new field once, like any other', () => {
    const filters = setFilterValues(
      setFilterValues(EMPTY_FILTERS, 'due_date', ['overdue', 'due_this_week']),
      'creator',
      [ANA],
    );
    expect(filterCount(filters)).toBe(2);
    expect(isFiltering(filters)).toBe(true);
  });
});

describe('groups and ranges (#706)', () => {
  const group = {
    match: 'any' as const,
    conditions: [
      { field: 'status' as const, op: 'is_any_of' as const, values: ['done' as const] },
      { field: 'assignee' as const, op: 'is_any_of' as const, values: [null] },
    ],
  };
  const grouped = setFilterGroups(filtersFromFields({ priority: ['high'] }), [group]);

  it('writes a group as one `g` parameter and reads it back', () => {
    const params = writeFilters('?first-run=1', grouped);
    expect(params.getAll('g')).toHaveLength(1);
    expect(params.get('priority')).toBe('high');
    expect(params.get('first-run')).toBe('1');
    expect(sameFilters(parseFilters(params), grouped)).toBe(true);
    expect(writeFilters(params, EMPTY_FILTERS).toString()).toBe('first-run=1');
  });

  it('drops a group it cannot read and keeps the rest', () => {
    const params = new URLSearchParams({ status: 'todo' });
    params.append('g', '{');
    params.append('g', '{"match":"all","conditions":[{"field":"nonsense","op":"is_any_of","values":["x"]}]}');
    expect(sameFilters(parseFilters(params), filtersFromFields({ status: ['todo'] }))).toBe(true);
  });

  it('keeps the groups when a section changes, and counts each once', () => {
    const next = toggleFilterValue(grouped, 'status', 'todo');
    expect(next.groups).toHaveLength(1);
    expect(filterCount(next)).toBe(3);
    expect(clearFilterField(next, 'status').groups).toHaveLength(1);
    expect(setFilterGroups(next, []).groups ?? []).toEqual([]);
    expect(isFiltering(setFilterGroups(EMPTY_FILTERS, [group]))).toBe(true);
    expect(matchesFilters(issue({ status: 'done' }), grouped, () => [])).toBe(true);
    expect(matchesFilters(issue({ status: 'todo' }), grouped, () => [])).toBe(false);
  });

  it('leaves a field the page does not honour out of a "match all" group only', () => {
    const all = setFilterGroups(EMPTY_FILTERS, [{ ...group, match: 'all' }]);
    expect(restrictFilters(all, ['status']).groups?.[0]?.conditions.map((c) => c.field)).toEqual(['status']);
    expect(restrictFilters(grouped, ['status', 'priority']).groups?.[0]?.conditions).toHaveLength(2);
  });

  it('sets a custom range beside the due date values, and instead of an age window', () => {
    let filters = toggleFilterValue(EMPTY_FILTERS, 'due_date', 'overdue');
    filters = setFilterRange(filters, 'due_date', { from: '2026-01-01', to: '2026-01-31' });
    expect(filterValues(filters, 'due_date')).toEqual(['overdue', '2026-01-01..2026-01-31']);
    expect(filterRange(filters, 'due_date')).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(filterRange(setFilterRange(filters, 'due_date', undefined), 'due_date')).toBeUndefined();
    expect(filterValues(setFilterRange(filters, 'due_date', undefined), 'due_date')).toEqual(['overdue']);

    let created = toggleFilterValue(EMPTY_FILTERS, 'created', 'last_7_days');
    created = setFilterRange(created, 'created', { from: '2026-01-01', to: null });
    expect(filterValues(created, 'created')).toEqual(['2026-01-01..']);
    expect(sameFilters(parseFilters(writeFilters('', created)), created)).toBe(true);
    expect(filterRange(created, 'updated')).toBeUndefined();
  });
});

describe('the fields of #775 in the URL', () => {
  it('keeps a comma and a percent sign of a content text', () => {
    const filters = setFilterValues(EMPTY_FILTERS, 'content', ['one, two', '50%2C', 'three']);
    const written = writeFilters('', filters);
    expect(filterValues(parseFilters(written), 'content')).toEqual(filterValues(filters, 'content'));
    expect(filterValues(parseFilters(written), 'content')).toHaveLength(3);
  });

  it('reads team statuses, estimates, the subscriber and the completion date, and drops what is none', () => {
    const status = '01939000-0000-7000-8000-000000000e01';
    const parsed = parseFilters(
      new URLSearchParams(
        `f=team_status:in:${status},nope&f=estimate:in:3,101,x&f=subscriber:in:me,you&f=completed:in:last_7d,never`,
      ),
    );
    expect(filterValues(parsed, 'team_status')).toEqual([status]);
    expect(filterValues(parsed, 'estimate')).toEqual(['3']);
    expect(filterValues(parsed, 'subscriber')).toEqual(['me']);
    expect(filterValues(parsed, 'completed')).toEqual(['last_7d']);
  });
});
