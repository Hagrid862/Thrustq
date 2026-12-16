// The issue filter model, version 2 (post-MVP roadmap P4, #420): which issues a list, a board or a saved view shows.
// Pure data and functions, no React and no store, so the web app and (#428) the issue API read one definition.
//
// A filter is `match` (`all` or `any`) and a flat list of conditions. A condition is a field, an operator and values.
// There are no nested groups. An MVP filter (#198, one array per field, AND across fields, OR within one) is the same
// thing as `match: all` with one `is_any_of` condition per field: `fromLegacyFilters` reads it, and nothing writes it.
import { z } from 'zod';
import { addDays, onOrBeforeWeekday, utcDate } from './cycle.js';
import { type IssuePriority, issuePrioritySchema } from './issue-priority.js';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';
import { uniqueList, uuidSchema } from './sync/types.js';

/** The `version` of the stored shape. A shape an older client can't read gets a new number. */
export const ISSUE_FILTER_VERSION = 2;

/**
 * The fields a condition can name, in the order the filters panel lists them. The first five are the MVP's (#198); the
 * rest came with #433: the creator, the cycle (#421) and the three dates.
 */
export const ISSUE_FILTER_FIELDS = [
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
] as const;
export type IssueFilterField = (typeof ISSUE_FILTER_FIELDS)[number];

/** The values of the due date: before today, or from Monday to Sunday of the week that today is in. No due date is `is_empty`. */
export const ISSUE_FILTER_DUE_VALUES = ['overdue', 'due_this_week'] as const;
/** The values of created and updated: the last 24 hours, 7 days or 30 days, counted back from now (not calendar days). */
export const ISSUE_FILTER_AGE_VALUES = ['last_24h', 'last_7d', 'last_30d'] as const;
/** The values of the cycle besides a cycle's ID: the running one(s) today, and the ones that have not started. No cycle is `is_empty`. */
export const ISSUE_FILTER_CYCLE_KEYWORDS = ['current', 'upcoming'] as const;
export type IssueFilterDueValue = (typeof ISSUE_FILTER_DUE_VALUES)[number];
export type IssueFilterAgeValue = (typeof ISSUE_FILTER_AGE_VALUES)[number];
export type IssueFilterCycleKeyword = (typeof ISSUE_FILTER_CYCLE_KEYWORDS)[number];

export const issueFilterMatchSchema = z.enum(['all', 'any']);
/** `all`: every condition holds. `any`: at least one does. */
export type IssueFilterMatch = z.infer<typeof issueFilterMatchSchema>;

/** The operators that take values: the issue's value is in the list, or it is not. */
export const issueFilterSetOperatorSchema = z.enum(['is_any_of', 'is_none_of']);
/** The operators that take none: the issue has no value in the field, or it has one. */
export const issueFilterEmptyOperatorSchema = z.enum(['is_empty', 'is_not_empty']);
export type IssueFilterSetOperator = z.infer<typeof issueFilterSetOperatorSchema>;
export type IssueFilterEmptyOperator = z.infer<typeof issueFilterEmptyOperatorSchema>;
export type IssueFilterOperator = IssueFilterSetOperator | IssueFilterEmptyOperator;

/** At most this many conditions in a filter. The panel offers ten fields, so this is room to spare, not a feature. */
export const MAX_ISSUE_FILTER_CONDITIONS = 20;

function valueCondition<F extends IssueFilterField, V extends z.ZodType>(field: F, value: V) {
  return z.strictObject({
    field: z.literal(field),
    op: issueFilterSetOperatorSchema,
    // A condition with no value would filter nothing, so it isn't one.
    values: uniqueList(value).min(1),
  });
}

function emptyCondition<F extends IssueFilterField>(field: F) {
  return z.strictObject({ field: z.literal(field), op: issueFilterEmptyOperatorSchema });
}

/**
 * One condition. The values depend on the field: statuses, priorities, label IDs, project IDs, creator IDs, and for the
 * assignee user IDs with `null` for "Unassigned". The due date takes `overdue` and `due_this_week`, created and updated
 * `last_24h`, `last_7d` and `last_30d`, the cycle `current`, `upcoming` or a cycle's ID. `is_empty` and `is_not_empty`
 * carry no `values` key. They are valid on every field: a status, a priority, a project, a creator, a creation time and
 * an update time are always set, so there `is_empty` matches nothing and `is_not_empty` everything; for the due date and
 * the cycle they are "no due date" and "no cycle".
 */
export const issueFilterConditionSchema = z.union([
  valueCondition('status', issueStatusSchema),
  emptyCondition('status'),
  valueCondition('priority', issuePrioritySchema),
  emptyCondition('priority'),
  valueCondition('label', uuidSchema),
  emptyCondition('label'),
  valueCondition('assignee', uuidSchema.nullable()),
  emptyCondition('assignee'),
  valueCondition('creator', uuidSchema),
  emptyCondition('creator'),
  valueCondition('project', uuidSchema),
  emptyCondition('project'),
  valueCondition('cycle', z.union([z.enum(ISSUE_FILTER_CYCLE_KEYWORDS), uuidSchema])),
  emptyCondition('cycle'),
  valueCondition('due_date', z.enum(ISSUE_FILTER_DUE_VALUES)),
  emptyCondition('due_date'),
  valueCondition('created', z.enum(ISSUE_FILTER_AGE_VALUES)),
  emptyCondition('created'),
  valueCondition('updated', z.enum(ISSUE_FILTER_AGE_VALUES)),
  emptyCondition('updated'),
]);
export type IssueFilterCondition = z.infer<typeof issueFilterConditionSchema>;

/** The filter as it is stored (`saved_view.filters`) and sent. `version` tells it from the MVP shape. */
export const issueFilterSchema = z.strictObject({
  version: z.literal(ISSUE_FILTER_VERSION),
  match: issueFilterMatchSchema,
  conditions: z.array(issueFilterConditionSchema).max(MAX_ISSUE_FILTER_CONDITIONS),
});
export type IssueFilter = z.infer<typeof issueFilterSchema>;

/** The MVP shape of `saved_view.filters` (#198, #128): each key an array, `null` in `assignee_ids` for "Unassigned". */
export const legacySavedViewFiltersSchema = z.strictObject({
  status: uniqueList(issueStatusSchema).optional(),
  priority: uniqueList(issuePrioritySchema).optional(),
  label_ids: uniqueList(uuidSchema).optional(),
  assignee_ids: uniqueList(uuidSchema.nullable()).optional(),
  project_ids: uniqueList(uuidSchema).optional(),
});
export type LegacySavedViewFilters = z.infer<typeof legacySavedViewFiltersSchema>;

/** The filter that keeps every issue. */
export const EMPTY_ISSUE_FILTER: IssueFilter = Object.freeze({
  version: ISSUE_FILTER_VERSION,
  match: 'all',
  conditions: Object.freeze([]) as unknown as IssueFilterCondition[],
});

/** An MVP filter as a v2 one: `match: all`, and an `is_any_of` condition for each field that has a value. */
export function fromLegacyFilters(legacy: LegacySavedViewFilters): IssueFilter {
  const conditions: IssueFilterCondition[] = [];
  if (legacy.status?.length) conditions.push({ field: 'status', op: 'is_any_of', values: [...legacy.status] });
  if (legacy.priority?.length) conditions.push({ field: 'priority', op: 'is_any_of', values: [...legacy.priority] });
  if (legacy.label_ids?.length) conditions.push({ field: 'label', op: 'is_any_of', values: [...legacy.label_ids] });
  if (legacy.assignee_ids?.length) {
    conditions.push({ field: 'assignee', op: 'is_any_of', values: [...legacy.assignee_ids] });
  }
  if (legacy.project_ids?.length)
    conditions.push({ field: 'project', op: 'is_any_of', values: [...legacy.project_ids] });
  return { version: ISSUE_FILTER_VERSION, match: 'all', conditions };
}

/** The part of an issue the predicate reads. */
export type FilterableIssue = {
  status: IssueStatus;
  priority: IssuePriority;
  assignee_id: string | null;
  project_id: string;
  creator_id: string;
  due_date: string | null;
  cycle_id: string | null;
  /** `YYYY-MM-DDTHH:mm:ss.sssZ`, as every timestamp of a row. */
  created_at: string;
  updated_at: string;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const AGE_WINDOW_MS: Record<IssueFilterAgeValue, number> = {
  last_24h: DAY_MS,
  last_7d: 7 * DAY_MS,
  last_30d: 30 * DAY_MS,
};
/** The day a week starts on for "due this week": Monday (ISO 8601). Product rule not decided: an open point of #433. */
export const ISSUE_FILTER_WEEK_START = 1;

const timeZoneFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(timeZone: string): Intl.DateTimeFormat {
  let format = timeZoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    timeZoneFormats.set(timeZone, format);
  }
  return format;
}

/** Whether `Intl` knows the name: an IANA time zone such as `Europe/Warsaw`, or `UTC`. */
export function isTimeZone(timeZone: string): boolean {
  try {
    dateFormat(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** An IANA time zone name, as the `time_zone` of the issue list and the web app's browser report it. */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isTimeZone, 'Not a time zone: use an IANA name such as Europe/Warsaw or UTC');

/** `YYYY-MM-DD` of an instant on the calendar of a time zone. */
export function localDate(instant: Date, timeZone: string): string {
  let year = '';
  let month = '';
  let day = '';
  for (const part of dateFormat(timeZone).formatToParts(instant)) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year.padStart(4, '0')}-${month}-${day}`;
}

/**
 * Everything a date condition needs about "now", worked out once: the filter then compares plain strings, so neither
 * the predicate over thousands of issues nor the SQL of the API does time zone arithmetic per issue, and both read the
 * same instants (the equivalence test pins `now`).
 */
export type IssueFilterClock = {
  /** The person's date, in their time zone: what "overdue" and "due this week" count from. */
  today: string;
  /** The Monday and the Sunday of the week `today` is in. */
  weekStart: string;
  weekEnd: string;
  /** Today in UTC: cycles start and end on whole days in UTC (P1), so `current` and `upcoming` read it. */
  utcToday: string;
  /** The oldest creation or update time that is still in each window, as a timestamp (`Z`, three digits). */
  since: Readonly<Record<IssueFilterAgeValue, string>>;
};

/** The clock for an instant and a time zone (UTC when none is given). Throws a `RangeError` for a name `Intl` doesn't know. */
export function issueFilterClock(now: Date = new Date(), timeZone = 'UTC'): IssueFilterClock {
  const today = localDate(now, timeZone);
  const weekStart = onOrBeforeWeekday(today, ISSUE_FILTER_WEEK_START);
  const since = (window: IssueFilterAgeValue) => new Date(now.getTime() - AGE_WINDOW_MS[window]).toISOString();
  return {
    today,
    weekStart,
    weekEnd: addDays(weekStart, 6),
    utcToday: utcDate(now),
    since: { last_24h: since('last_24h'), last_7d: since('last_7d'), last_30d: since('last_30d') },
  };
}

/** The first and the last day of a cycle, as the filter reads a cycle it is not given the row of. */
export type CycleSpan = { readonly starts_on: string; readonly ends_on: string };

/** What a predicate needs besides the issue: the clock, and the dates of a cycle (the cycles of the local copy). */
export type IssueFilterContext = {
  clock: IssueFilterClock;
  /** The dates of a cycle, or `undefined` for one this copy doesn't hold: `current` and `upcoming` don't match it. */
  cycleOf: (cycleId: string) => CycleSpan | undefined;
};

/** Now, in UTC, with no cycles known: for a filter with no date or cycle condition, and for tests that don't care. */
function defaultContext(): IssueFilterContext {
  return { clock: issueFilterClock(), cycleOf: () => undefined };
}

/** Whether a condition filters anything: one that wants values and has none is left out (the MVP rule: empty filters nothing). */
function isEffective(condition: IssueFilterCondition): boolean {
  return !('values' in condition) || condition.values.length > 0;
}

/** Whether the filter has a condition that narrows the issues. */
export function isIssueFilterActive(filter: IssueFilter): boolean {
  return filter.conditions.some(isEffective);
}

type Test = (issue: FilterableIssue) => boolean;
type LabelTest = (issue: FilterableIssue, labelIds: (issue: FilterableIssue) => readonly string[]) => boolean;
type Condition<F extends IssueFilterField> = IssueFilterCondition & { field: F };

/** The one value of a field an issue has: `null` when it has none. Not for labels, which are many. */
function scalar(
  field: 'status' | 'priority' | 'assignee' | 'project' | 'creator',
): (issue: FilterableIssue) => string | null {
  switch (field) {
    case 'status':
      return (issue) => issue.status;
    case 'priority':
      return (issue) => issue.priority;
    case 'assignee':
      return (issue) => issue.assignee_id;
    case 'project':
      return (issue) => issue.project_id;
    case 'creator':
      return (issue) => issue.creator_id;
  }
}

/**
 * What a condition says, as two tests: whether the issue holds one of the values, and whether it has no value at all.
 * The four operators are built from them in `operatorTest`, the same for every field.
 */
type FieldTests = { holds: Test; isEmpty: Test };

const never: Test = () => false;

/** The values the condition names, when it names some (`is_any_of`, `is_none_of`), as strings; an empty list otherwise. */
function valuesOf(condition: IssueFilterCondition): readonly (string | null)[] {
  return 'values' in condition ? condition.values : [];
}

function scalarTests(condition: IssueFilterCondition & { field: Parameters<typeof scalar>[0] }): FieldTests {
  const read = scalar(condition.field);
  const wanted = new Set<string | null>(valuesOf(condition));
  return { holds: (issue) => wanted.has(read(issue)), isEmpty: (issue) => read(issue) === null };
}

function dueTests(condition: Condition<'due_date'>, { clock }: IssueFilterContext): FieldTests {
  const values = new Set<string>(valuesOf(condition) as readonly string[]);
  const parts: Test[] = [];
  if (values.has('overdue')) parts.push((issue) => issue.due_date !== null && issue.due_date < clock.today);
  if (values.has('due_this_week')) {
    parts.push(
      (issue) => issue.due_date !== null && issue.due_date >= clock.weekStart && issue.due_date <= clock.weekEnd,
    );
  }
  return { holds: (issue) => parts.some((part) => part(issue)), isEmpty: (issue) => issue.due_date === null };
}

function ageTests(condition: Condition<'created' | 'updated'>, { clock }: IssueFilterContext): FieldTests {
  // Windows are nested, so any of them is the widest one: the oldest cutoff.
  const cutoffs = (valuesOf(condition) as readonly IssueFilterAgeValue[]).map((value) => clock.since[value]);
  const oldest = cutoffs.reduce((a, b) => (a < b ? a : b), '9999');
  const read =
    condition.field === 'created'
      ? (issue: FilterableIssue) => issue.created_at
      : (issue: FilterableIssue) => issue.updated_at;
  return { holds: (issue) => read(issue) >= oldest, isEmpty: never };
}

function cycleTests(condition: Condition<'cycle'>, { clock, cycleOf }: IssueFilterContext): FieldTests {
  const values = new Set<string>(valuesOf(condition) as readonly string[]);
  const current = values.has('current');
  const upcoming = values.has('upcoming');
  // Read each cycle once per predicate: thousands of issues sit in a handful of cycles.
  const state = new Map<string, 'current' | 'upcoming' | 'other'>();
  const stateOf = (cycleId: string) => {
    let known = state.get(cycleId);
    if (!known) {
      const span = cycleOf(cycleId);
      known =
        span && span.starts_on <= clock.utcToday && span.ends_on >= clock.utcToday
          ? 'current'
          : span && span.starts_on > clock.utcToday
            ? 'upcoming'
            : 'other';
      state.set(cycleId, known);
    }
    return known;
  };
  return {
    holds: (issue) => {
      const id = issue.cycle_id;
      if (id === null) return false;
      if (values.has(id)) return true;
      if (!current && !upcoming) return false;
      const now = stateOf(id);
      return (current && now === 'current') || (upcoming && now === 'upcoming');
    },
    isEmpty: (issue) => issue.cycle_id === null,
  };
}

function fieldTests(condition: IssueFilterCondition, context: IssueFilterContext): FieldTests {
  switch (condition.field) {
    case 'status':
    case 'priority':
    case 'assignee':
    case 'project':
    case 'creator':
      return scalarTests(condition as IssueFilterCondition & { field: Parameters<typeof scalar>[0] });
    case 'due_date':
      return dueTests(condition as Condition<'due_date'>, context);
    case 'created':
    case 'updated':
      return ageTests(condition as Condition<'created' | 'updated'>, context);
    case 'cycle':
      return cycleTests(condition as Condition<'cycle'>, context);
    case 'label':
      throw new Error('labels are tested apart');
  }
}

function operatorTest(condition: IssueFilterCondition, context: IssueFilterContext): Test {
  const { holds, isEmpty } = fieldTests(condition, context);
  switch (condition.op) {
    case 'is_any_of':
      return holds;
    case 'is_none_of':
      return (issue) => !holds(issue);
    case 'is_empty':
      return isEmpty;
    case 'is_not_empty':
      return (issue) => !isEmpty(issue);
  }
}

function labelTest(condition: IssueFilterCondition & { field: 'label' }): LabelTest {
  switch (condition.op) {
    case 'is_any_of': {
      const wanted = new Set<string>(condition.values);
      return (issue, labelIds) => labelIds(issue).some((id) => wanted.has(id));
    }
    case 'is_none_of': {
      const unwanted = new Set<string>(condition.values);
      return (issue, labelIds) => !labelIds(issue).some((id) => unwanted.has(id));
    }
    case 'is_empty':
      return (issue, labelIds) => labelIds(issue).length === 0;
    case 'is_not_empty':
      return (issue, labelIds) => labelIds(issue).length > 0;
  }
}

/** The predicate of a filter: the issue, and how to read its label IDs. */
export type IssueFilterPredicate = (
  issue: FilterableIssue,
  labelIds: (issue: FilterableIssue) => readonly string[],
) => boolean;

/**
 * The predicate of a filter, made once and run over many issues (the sets are built here, not per issue).
 *
 * - No effective condition keeps every issue, under `all` and under `any` alike.
 * - `labelIds` is read only for an issue that reaches a label condition: the conditions on the issue's own fields run
 *   first, and a result they already decide never looks at labels. A list with no label condition never calls it.
 * - `context` is "now", the person's time zone and the cycles (see `IssueFilterContext`). Without it the filter reads
 *   the current time in UTC and knows no cycle's dates, so `current` and `upcoming` match nothing.
 */
export function compileIssueFilter(filter: IssueFilter, context?: IssueFilterContext): IssueFilterPredicate {
  const when = context ?? defaultContext();
  const own: Test[] = [];
  const labels: LabelTest[] = [];
  for (const condition of filter.conditions) {
    if (!isEffective(condition)) continue;
    if (condition.field === 'label') labels.push(labelTest(condition));
    else own.push(operatorTest(condition, when));
  }
  if (own.length === 0 && labels.length === 0) return () => true;
  if (filter.match === 'any') {
    return (issue, labelIds) => own.some((test) => test(issue)) || labels.some((test) => test(issue, labelIds));
  }
  return (issue, labelIds) => own.every((test) => test(issue)) && labels.every((test) => test(issue, labelIds));
}

/** Whether one issue passes the filter. To test many issues, compile once with `compileIssueFilter`. */
export function matchesIssueFilter(
  issue: FilterableIssue,
  filter: IssueFilter,
  labelIds: (issue: FilterableIssue) => readonly string[],
  context?: IssueFilterContext,
): boolean {
  return compileIssueFilter(filter, context)(issue, labelIds);
}

/** The fields whose values have an order of their own; a value not listed (a cycle's ID) goes after, in the order given. */
const VALUE_ORDER: Partial<Record<IssueFilterField, readonly string[]>> = {
  status: issueStatusSchema.options,
  priority: issuePrioritySchema.options,
  cycle: ISSUE_FILTER_CYCLE_KEYWORDS,
  due_date: ISSUE_FILTER_DUE_VALUES,
  created: ISSUE_FILTER_AGE_VALUES,
  updated: ISSUE_FILTER_AGE_VALUES,
};

function valuesOrdered(field: IssueFilterField, values: readonly (string | null)[]): (string | null)[] {
  const unique = [...new Set(values)];
  const order = VALUE_ORDER[field];
  if (!order) return unique;
  const rank = (value: string | null) => {
    const index = value === null ? -1 : order.indexOf(value);
    return index < 0 ? order.length : index;
  };
  return unique.sort((a, b) => rank(a) - rank(b));
}

/**
 * The same filter in canonical form, so equal filters compare equal: values once each (statuses and priorities in
 * workflow order), conditions that filter nothing and repeated conditions left out, and `match` `all` when there is at
 * most one condition (it makes no difference then). The order of the conditions is kept.
 */
export function normalizeIssueFilter(filter: IssueFilter): IssueFilter {
  const seen = new Set<string>();
  const conditions: IssueFilterCondition[] = [];
  for (const condition of filter.conditions) {
    if (!isEffective(condition)) continue;
    const next = (
      'values' in condition
        ? { field: condition.field, op: condition.op, values: valuesOrdered(condition.field, condition.values) }
        : { field: condition.field, op: condition.op }
    ) as IssueFilterCondition;
    const key = issueFilterConditionKey(next);
    if (seen.has(key)) continue;
    seen.add(key);
    conditions.push(next);
  }
  return { version: ISSUE_FILTER_VERSION, match: conditions.length > 1 ? filter.match : 'all', conditions };
}

function issueFilterConditionKey(condition: IssueFilterCondition): string {
  const values = 'values' in condition ? condition.values.map((value) => value ?? '').join(',') : '';
  return `${condition.field}:${condition.op}:${values}`;
}

/** A stable text for a filter, used as a cache key: the same filter always gives the same text. */
export function issueFilterKey(filter: IssueFilter): string {
  const { match, conditions } = normalizeIssueFilter(filter);
  return `${match}|${conditions.map(issueFilterConditionKey).join('|')}`;
}

/** A stored `saved_view.filters`, either shape, as a v2 filter. */
export function storedFiltersToIssueFilter(stored: IssueFilter | LegacySavedViewFilters): IssueFilter {
  return 'version' in stored ? stored : fromLegacyFilters(stored);
}
