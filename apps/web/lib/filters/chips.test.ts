import type { IssueFilterCondition } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { filterChips, rangeName } from './chips';
import { type FilterField, filtersFromFields, NO_ASSIGNEE } from './model';

const ALL: readonly FilterField[] = [
  'status',
  'priority',
  'label',
  'assignee',
  'creator',
  'project',
  'cycle',
  'due_date',
  'created',
  'updated',
];
const names: Record<string, string> = { todo: 'Todo', done: 'Done', urgent: 'Urgent', a: 'Ana', b: 'Ben', c: 'Cy' };
const nameOf = (_field: FilterField, value: string) => (value === NO_ASSIGNEE ? 'No assignee' : names[value]);
const v2 = (...conditions: IssueFilterCondition[]) => ({ version: 2 as const, match: 'all' as const, conditions });

describe('filter chips', () => {
  it('make one chip per field, in the panel order, as the MVP did', () => {
    const filters = filtersFromFields({ priority: ['urgent'], status: ['todo', 'done'] });
    expect(filterChips(filters, nameOf, ALL)).toEqual([
      { field: 'status', name: 'Status', operator: ':', value: 'Todo, Done' },
      { field: 'priority', name: 'Priority', operator: ':', value: 'Urgent' },
    ]);
  });

  it('spell out two names and count the rest', () => {
    const chips = filterChips(filtersFromFields({ assignee: ['a', 'b', 'c', NO_ASSIGNEE] }), nameOf, ALL);
    expect(chips[0]?.value).toBe('Ana, Ben +2');
  });

  it('name a value that is gone "Unknown", so the chip can still be removed', () => {
    expect(filterChips(filtersFromFields({ label: ['gone'] }), nameOf, ALL)[0]?.value).toBe('Unknown');
  });

  it('read "is not" as the chip’s operator: "Label is not Bug"', () => {
    const chips = filterChips(v2({ field: 'label', op: 'is_none_of', values: ['a', 'b', 'c'] }), nameOf, ALL);
    expect(chips).toEqual([{ field: 'label', name: 'Label', operator: 'is not', value: 'Ana, Ben +1' }]);
  });

  it('name the issues with no label and no assignee, and "is not" them', () => {
    const chips = filterChips(
      v2(
        { field: 'label', op: 'is_empty' },
        { field: 'assignee', op: 'is_none_of', values: [null] },
        { field: 'project', op: 'is_not_empty' },
        { field: 'status', op: 'is_empty' },
      ),
      nameOf,
      ALL,
    );
    expect(chips).toEqual([
      { field: 'status', name: 'Status', operator: 'is', value: 'empty' },
      { field: 'label', name: 'Label', operator: ':', value: 'No label' },
      { field: 'assignee', name: 'Assignee', operator: 'is not', value: 'No assignee' },
      { field: 'project', name: 'Project', operator: 'is not', value: 'empty' },
    ]);
    const notNone = filterChips(v2({ field: 'label', op: 'is_not_empty' }), nameOf, ALL);
    expect(notNone).toEqual([{ field: 'label', name: 'Label', operator: 'is not', value: 'No label' }]);
  });

  it('share one chip when a field has several conditions, as a link can make', () => {
    const chips = filterChips(
      v2(
        { field: 'status', op: 'is_any_of', values: ['todo'] },
        { field: 'status', op: 'is_none_of', values: ['done'] },
      ),
      nameOf,
      ALL,
    );
    expect(chips).toEqual([{ field: 'status', name: 'Status', operator: ':', value: 'Todo; is not Done' }]);
  });

  it('leave out the fields a page does not honour', () => {
    const filters = filtersFromFields({ status: ['todo'], project: ['x'] });
    expect(filterChips(filters, nameOf, ['status']).map((chip) => chip.field)).toEqual(['status']);
  });
});

describe('chips for the fields of #433', () => {
  const named = (_field: FilterField, value: string) =>
    ({ overdue: 'Overdue', due_this_week: 'Due this week', last_7d: 'Last 7 days', current: 'Current', a: 'Ana' })[
      value
    ];

  it('read "Due date: Overdue", "Created is not Last 7 days", "Cycle: Current", "Creator: Ana"', () => {
    const chips = filterChips(
      v2(
        { field: 'creator', op: 'is_any_of', values: ['a'] },
        { field: 'cycle', op: 'is_any_of', values: ['current'] },
        { field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] },
        { field: 'created', op: 'is_none_of', values: ['last_7d'] },
      ),
      named,
      ALL,
    );
    expect(chips).toEqual([
      { field: 'creator', name: 'Creator', operator: ':', value: 'Ana' },
      { field: 'cycle', name: 'Cycle', operator: ':', value: 'Current' },
      { field: 'due_date', name: 'Due date', operator: ':', value: 'Overdue, Due this week' },
      { field: 'created', name: 'Created', operator: 'is not', value: 'Last 7 days' },
    ]);
  });

  it('name "no cycle" and "no due date", and "is not" them', () => {
    const chips = filterChips(
      v2(
        { field: 'cycle', op: 'is_empty' },
        { field: 'due_date', op: 'is_not_empty' },
        { field: 'updated', op: 'is_empty' },
      ),
      named,
      ALL,
    );
    expect(chips).toEqual([
      { field: 'cycle', name: 'Cycle', operator: ':', value: 'No cycle' },
      { field: 'due_date', name: 'Due date', operator: 'is not', value: 'No due date' },
      { field: 'updated', name: 'Updated', operator: 'is', value: 'empty' },
    ]);
  });

  it('leave out a field the page does not have', () => {
    const chips = filterChips(v2({ field: 'cycle', op: 'is_any_of', values: ['current'] }), named, ['status', 'label']);
    expect(chips).toEqual([]);
  });
});

describe('chips of groups and ranges (#706)', () => {
  it('say a group in words, with a group inside it in brackets', () => {
    const filters = {
      version: 3 as const,
      match: 'all' as const,
      conditions: [],
      groups: [
        {
          match: 'any' as const,
          conditions: [{ field: 'status' as const, op: 'is_any_of' as const, values: ['done' as const] }],
          groups: [
            {
              match: 'all' as const,
              conditions: [
                { field: 'status' as const, op: 'is_any_of' as const, values: ['todo' as const] },
                { field: 'priority' as const, op: 'is_none_of' as const, values: ['urgent' as const] },
              ],
            },
          ],
        },
      ],
    };
    expect(filterChips(filters, nameOf, ALL)).toEqual([
      {
        field: 'group:0',
        name: 'Group',
        operator: ':',
        value: 'Status: Done or (Status: Todo and Priority is not Urgent)',
      },
    ]);
  });

  it('name a custom range by its days, open on either side', () => {
    expect(rangeName('2026-01-05..2026-01-05')).not.toContain(' to ');
    expect(rangeName('2026-01-05..')).toMatch(/^From /);
    expect(rangeName('..2026-01-05')).toMatch(/^Until /);
    expect(rangeName('2026-01-05..2026-02-01')).toMatch(/ to /);
    expect(rangeName('overdue')).toBeUndefined();
  });
});
