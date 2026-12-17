import type {
  IssueFilterAgeValue,
  IssueFilterCondition,
  IssueFilterCycleKeyword,
  IssueFilterDueValue,
} from '@thrustq/shared';
import { conditionValues, type FilterField, type IssueFilters } from './model';

/** The field names the chips and the panel's sections read: "Status: Todo". */
export const FIELD_NAMES: Record<FilterField, string> = {
  status: 'Status',
  priority: 'Priority',
  label: 'Label',
  assignee: 'Assignee',
  creator: 'Creator',
  project: 'Project',
  cycle: 'Cycle',
  due_date: 'Due date',
  created: 'Created',
  updated: 'Updated',
};

/** What the filters say for the issues that have no assignee, no label, no cycle and no due date. */
export const NO_ASSIGNEE_NAME = 'No assignee';
export const NO_LABEL_NAME = 'No label';
export const NO_CYCLE_NAME = 'No cycle';
export const NO_DUE_DATE_NAME = 'No due date';

/** The words for the fixed values of the due date, the two time fields and the cycle (#433). */
export const DUE_DATE_NAMES: Record<IssueFilterDueValue, string> = {
  overdue: 'Overdue',
  due_this_week: 'Due this week',
};
export const AGE_NAMES: Record<IssueFilterAgeValue, string> = {
  last_24h: 'Last 24 hours',
  last_7d: 'Last 7 days',
  last_30d: 'Last 30 days',
};
export const CYCLE_KEYWORD_NAMES: Record<IssueFilterCycleKeyword, string> = {
  current: 'Current',
  upcoming: 'Upcoming',
};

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
        operator: hasNamedEmpty(condition.field) ? ':' : 'is',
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

/** The fields whose "is empty" has a name of its own ("No label"), so the chip reads "Label: No label". */
function hasNamedEmpty(field: FilterField): boolean {
  return field === 'label' || field === 'assignee' || field === 'cycle' || field === 'due_date';
}

/** The value of "is empty": the issues with no label, no assignee, no cycle, no due date; for a field that is always set, "empty". */
function emptyName(field: FilterField): string {
  switch (field) {
    case 'label':
      return NO_LABEL_NAME;
    case 'assignee':
      return NO_ASSIGNEE_NAME;
    case 'cycle':
      return NO_CYCLE_NAME;
    case 'due_date':
      return NO_DUE_DATE_NAME;
    default:
      return 'empty';
  }
}
