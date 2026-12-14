import type { IssueFilterCondition } from '@thrustq/shared';
import { conditionValues, type FilterField, type IssueFilters } from './model';

/** The field names the chips and the panel's sections read: "Status: Todo". */
export const FIELD_NAMES: Record<FilterField, string> = {
  status: 'Status',
  priority: 'Priority',
  label: 'Label',
  assignee: 'Assignee',
  project: 'Project',
};

/** One chip of the filter bar: a field and what is selected in it. */
export type FilterChipModel = {
  field: FilterField;
  /** "Status". */
  name: string;
  /** "Todo, In Progress", or "is not Done" for a condition that isn't "is any of". */
  value: string;
};

/** How many names a chip spells out before it says "+n": the 36 px bar has room for a few chips, not for a list. */
const NAMES_SHOWN = 2;

/**
 * The chips for a set of filters, in the panel's field order, one per field that has a condition (F11 step 2; the
 * conditions of one field share its chip until the panel shows them apart, #422). `nameOf` turns a value into what the
 * person reads; a value it can't name (a label deleted since the link was made) reads "Unknown", so the chip can still
 * be removed.
 */
export function filterChips(
  filters: IssueFilters,
  nameOf: (field: FilterField, value: string) => string | undefined,
  fields: readonly FilterField[],
): FilterChipModel[] {
  const chips: FilterChipModel[] = [];
  for (const field of fields) {
    const parts = filters.conditions
      .filter((condition) => condition.field === field)
      .flatMap((condition) => {
        const part = describe(condition, (value) => nameOf(field, value) ?? 'Unknown');
        return part ? [part] : [];
      });
    if (parts.length > 0) chips.push({ field, name: FIELD_NAMES[field], value: parts.join('; ') });
  }
  return chips;
}

function describe(condition: IssueFilterCondition, name: (value: string) => string): string | undefined {
  switch (condition.op) {
    case 'is_empty':
      return 'is empty';
    case 'is_not_empty':
      return 'is not empty';
    case 'is_any_of':
    case 'is_none_of': {
      const values = conditionValues(condition);
      if (values.length === 0) return undefined;
      const names = values.map(name);
      const shown = names.slice(0, NAMES_SHOWN).join(', ');
      const rest = names.length - NAMES_SHOWN;
      const list = rest > 0 ? `${shown} +${rest}` : shown;
      return condition.op === 'is_none_of' ? `is not ${list}` : list;
    }
  }
}

/** What the assignee filter calls the issues nobody has. */
export const UNASSIGNED_NAME = 'Unassigned';
