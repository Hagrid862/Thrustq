import {
  type IssueFilterAgeValue,
  type IssueFilterCondition,
  type IssueFilterCycleKeyword,
  type IssueFilterDueValue,
  type IssueFilterGroup,
  type IssueFilterRelationValue,
  parseIssueFilterDateRange,
  type SlaState,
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
  team: 'Team',
  milestone: 'Milestone',
  parent: 'Parent issue',
  relation: 'Relation',
  team_status: 'Team status',
  estimate: 'Estimate',
  subscriber: 'Subscriber',
  content: 'Content',
  completed: 'Completed',
  sla: 'SLA',
};

/** What the filters say for the issues that have no assignee, no label, no cycle and no due date. */
export const SUBSCRIBER_ME_NAME = 'Me';
export const NO_ASSIGNEE_NAME = 'No assignee';
export const NO_LABEL_NAME = 'No label';
export const NO_CYCLE_NAME = 'No cycle';
export const NO_DUE_DATE_NAME = 'No due date';
export const NO_MILESTONE_NAME = 'No milestone';
export const NO_PARENT_NAME = 'No parent issue';
export const NO_RELATION_NAME = 'No relations';
export const NO_ESTIMATE_NAME = 'No estimate';
export const NOT_COMPLETED_NAME = 'Not completed';
export const NO_DESCRIPTION_NAME = 'No description';
export const NO_TEAM_STATUS_NAME = 'No team status';
export const NO_SLA_NAME = 'No SLA';

export const SLA_STATE_NAMES: Record<SlaState, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'Breached',
  met: 'Met',
  missed: 'Missed',
};

export const RELATION_NAMES: Record<IssueFilterRelationValue, string> = {
  blocked: 'Blocked',
  blocking: 'Blocking',
  related: 'Related',
  duplicate: 'Duplicate',
  has_sub_issues: 'Has sub-issues',
};

const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const dayName = (date: string) => day.format(new Date(`${date}T00:00:00.000Z`));

/** A custom range in words: "Jan 1, 2026 to Jan 31, 2026", "From Jan 1, 2026", "Until Jan 31, 2026". */
export function rangeName(value: string): string | undefined {
  const range = parseIssueFilterDateRange(value);
  if (!range) return undefined;
  const { from, to } = range;
  if (from === null) return `Until ${dayName(to as string)}`;
  if (to === null) return `From ${dayName(from)}`;
  return from === to ? dayName(from) : `${dayName(from)} to ${dayName(to)}`;
}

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

/** One chip of the filter bar: a field and what is selected in it, or one group (#706). */
export type FilterChipModel = {
  field: FilterField | `group:${number}`;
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
  // A group is shown whatever fields the page honours: what stayed in it narrows the list.
  for (const [index, group] of (filters.groups ?? []).entries()) {
    chips.push({ field: `group:${index}`, name: 'Group', operator: ':', value: describeGroup(group, nameOf) });
  }
  return chips;
}

/** A group in words: "Status: Todo or Priority: Urgent", a group inside it in brackets. */
export function describeGroup(
  group: IssueFilterGroup,
  nameOf: (field: FilterField, value: string) => string | undefined,
): string {
  const parts = group.conditions.flatMap((condition) => {
    const part = describe(condition, (value) => nameOf(condition.field, value) ?? 'Unknown');
    if (!part) return [];
    const operator = part.operator === ':' ? ':' : ` ${part.operator}`;
    return [`${FIELD_NAMES[condition.field]}${operator} ${part.value}`];
  });
  for (const child of group.groups ?? []) parts.push(`(${describeGroup(child, nameOf)})`);
  return parts.join(group.match === 'any' ? ' or ' : ' and ');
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

/** The words for "is empty" of the fields that have them ("No label"), so the chip reads "Label: No label". */
const EMPTY_NAMES: Partial<Record<FilterField, string>> = {
  label: NO_LABEL_NAME,
  assignee: NO_ASSIGNEE_NAME,
  cycle: NO_CYCLE_NAME,
  due_date: NO_DUE_DATE_NAME,
  milestone: NO_MILESTONE_NAME,
  parent: NO_PARENT_NAME,
  relation: NO_RELATION_NAME,
  estimate: NO_ESTIMATE_NAME,
  completed: NOT_COMPLETED_NAME,
  content: NO_DESCRIPTION_NAME,
  team_status: NO_TEAM_STATUS_NAME,
  sla: NO_SLA_NAME,
};

function hasNamedEmpty(field: FilterField): boolean {
  return EMPTY_NAMES[field] !== undefined;
}

/** The value of "is empty": the issues with no label, no assignee and so on; for a field that is always set, "empty". */
function emptyName(field: FilterField): string {
  return EMPTY_NAMES[field] ?? 'empty';
}
