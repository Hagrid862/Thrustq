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

/** What the filters say for the issues that have no assignee, and no label. */
export const NO_ASSIGNEE_NAME = 'No assignee';
export const NO_LABEL_NAME = 'No label';

/** The chip's operator: ":" for "is" (the `filter/chip` of the design reads "Status: Todo"), or the words for the rest. */
export type ChipOperator = ':' | 'is' | 'is not';

/** One chip of the filter bar: a field and what is selected in it. */
export type FilterChipModel = {
  field: FilterField;
  /** "Status". */
  name: string;
  /** ":" in "Status: Todo", "is not" in "Label is not Bug". */
  operator: ChipOperator;
  /** "Todo, In Progress". */
  value: string;
};

/** How many names a chip spells out before it says "+n": the 36 px bar has room for a few chips, not for a list. */
const NAMES_SHOWN = 2;

type Part = { operator: ChipOperator; value: string };

/**
 * The chips for a set of filters, in the panel's field order, one per field that has a condition (F11 step 2). The
 * panel makes one condition per field, and then the chip reads "Label is not Bug". A field with several conditions (a
 * link can carry them) shares one chip, "Status: Todo; is not Done". `nameOf` turns a value into what the person reads;
 * a value it can't name (a label deleted since the link was made) reads "Unknown", so the chip can still be removed.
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
    const [only] = parts;
    if (!only) continue;
    if (parts.length === 1) {
      chips.push({ field, name: FIELD_NAMES[field], operator: only.operator, value: only.value });
    } else {
      const value = parts.map((part) => (part.operator === ':' ? part.value : `${part.operator} ${part.value}`));
      chips.push({ field, name: FIELD_NAMES[field], operator: ':', value: value.join('; ') });
    }
  }
  return chips;
}

function describe(condition: IssueFilterCondition, name: (value: string) => string): Part | undefined {
  switch (condition.op) {
    case 'is_empty':
      return {
        operator: condition.field === 'label' || condition.field === 'assignee' ? ':' : 'is',
        value: emptyName(condition.field),
      };
    case 'is_not_empty':
      return { operator: 'is not', value: emptyName(condition.field) };
    case 'is_any_of':
    case 'is_none_of': {
      const values = conditionValues(condition);
      if (values.length === 0) return undefined;
      const names = values.map(name);
      const shown = names.slice(0, NAMES_SHOWN).join(', ');
      const rest = names.length - NAMES_SHOWN;
      const list = rest > 0 ? `${shown} +${rest}` : shown;
      return { operator: condition.op === 'is_none_of' ? 'is not' : ':', value: list };
    }
  }
}

/** The value of "is empty": the issues with no label, with no assignee; for a field that is always set, "empty". */
function emptyName(field: FilterField): string {
  if (field === 'label') return NO_LABEL_NAME;
  if (field === 'assignee') return NO_ASSIGNEE_NAME;
  return 'empty';
}
