import type { FilterField, IssueFilters } from './model';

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
  /** "Todo, In Progress". */
  value: string;
};

/** How many names a chip spells out before it says "+n": the 36 px bar has room for a few chips, not for a list. */
const NAMES_SHOWN = 2;

/**
 * The chips for a set of filters, in the panel's field order, one per field that has a value (F11 step 2). `nameOf`
 * turns a value into what the person reads; a value it can't name (a label deleted since the link was made) reads
 * "Unknown", so the chip can still be removed.
 */
export function filterChips(
  filters: IssueFilters,
  nameOf: (field: FilterField, value: string) => string | undefined,
  fields: readonly FilterField[],
): FilterChipModel[] {
  const chips: FilterChipModel[] = [];
  for (const field of fields) {
    const values = filters[field];
    if (values.length === 0) continue;
    const names = values.map((value) => nameOf(field, value) ?? 'Unknown');
    const shown = names.slice(0, NAMES_SHOWN).join(', ');
    const rest = names.length - NAMES_SHOWN;
    chips.push({ field, name: FIELD_NAMES[field], value: rest > 0 ? `${shown} +${rest}` : shown });
  }
  return chips;
}

/** What the assignee filter calls the issues nobody has. */
export const UNASSIGNED_NAME = 'Unassigned';
