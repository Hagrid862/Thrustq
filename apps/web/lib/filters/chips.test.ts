import type { IssueFilterCondition } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { filterChips } from './chips';
import { type FilterField, filtersFromFields, NO_ASSIGNEE } from './model';

const ALL: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];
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
