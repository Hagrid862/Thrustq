// The issue filter model, version 2 (post-MVP roadmap P4, #420): which issues a list, a board or a saved view shows.
// Pure data and functions, no React and no store, so the web app and (#428) the issue API read one definition.
//
// A filter is `match` (`all` or `any`), a list of conditions and, since version 3 (#706), groups: each group is again a
// `match`, conditions and groups, so "A and (B or C)" can be said. A condition is a field, an operator and values.
// A filter that needs nothing of version 3 is written as version 2, so a client or a script that knows only version 2
// keeps reading and writing it. An MVP filter (#198, one array per field, AND across fields, OR within one) is the same
// thing as `match: all` with one `is_any_of` condition per field: `fromLegacyFilters` reads it, and nothing writes it.
import { z } from 'zod';
import { addDays, onOrBeforeWeekday, utcDate } from './cycle.js';
import { ESTIMATE_MAX } from './estimate.js';
import { type IssuePriority, issuePrioritySchema } from './issue-priority.js';
import { fold } from './issue-search.js';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';
import { type SlaState, slaStateOf } from './sla.js';
import { uniqueList, uuidSchema } from './sync/types.js';
import { lengthBetween } from './text.js';

/** The `version` of the stored shape. A shape an older client can't read gets a new number. */
export const ISSUE_FILTER_VERSION = 2;
/** A filter with groups, or with a field or a value that came after version 2 (#706): see `issueFilterVersionOf`. */
export const ISSUE_FILTER_NESTED_VERSION = 3;

/**
 * The fields a condition can name, in the order the filters panel lists them. The first five are the MVP's (#198); the
 * next five came with #433 (the creator, the cycle of #421 and the three dates), four with #706, five with #775 and the
 * SLA with #810. Those of #706, #775 and #810 need version 3.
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
  'team',
  'milestone',
  'parent',
  'relation',
  'team_status',
  'estimate',
  'subscriber',
  'content',
  'completed',
  'sla',
] as const;
export type IssueFilterField = (typeof ISSUE_FILTER_FIELDS)[number];

/** The values of the due date: before today, or from Monday to Sunday of the week that today is in. No due date is `is_empty`. */
export const ISSUE_FILTER_DUE_VALUES = ['overdue', 'due_this_week'] as const;
/** The values of created and updated: the last 24 hours, 7 days or 30 days, counted back from now (not calendar days). */
export const ISSUE_FILTER_AGE_VALUES = ['last_24h', 'last_7d', 'last_30d'] as const;
/** The values of the cycle besides a cycle's ID: the running one(s) today, and the ones that have not started. No cycle is `is_empty`. */
export const ISSUE_FILTER_CYCLE_KEYWORDS = ['current', 'upcoming'] as const;
/**
 * The values of the relation field (P15, #706): the issue is blocked by an open issue (what the "blocked" mark says), is
 * open and blocks an open issue, is related to one, is a duplicate of one, or has sub-issues. Only an issue the person
 * can see counts on the other end. No relation at all is `is_empty`.
 */
export const ISSUE_FILTER_RELATION_VALUES = ['blocked', 'blocking', 'related', 'duplicate', 'has_sub_issues'] as const;
/**
 * The one value of the subscriber field: the person who reads the filter, so a shared view means whoever opens it.
 * Who else is subscribed to an issue is not synced: a person's choices are theirs alone.
 */
export const ISSUE_FILTER_SUBSCRIBER_VALUES = ['me'] as const;
/**
 * The values of the SLA field (#810): the states of `slaStateOf`. A running SLA is on track, at risk or breached; a
 * finished one was met or missed. No SLA is `is_empty`.
 */
export const ISSUE_FILTER_SLA_VALUES = [
  'on_track',
  'at_risk',
  'breached',
  'met',
  'missed',
] as const satisfies readonly SlaState[];
/** The longest text the content field looks for. */
export const ISSUE_FILTER_CONTENT_MAX_LENGTH = 200;
/** How much of a description the content field reads, as the search does (`issue_search`, migration 0031). */
export const ISSUE_FILTER_CONTENT_SEARCHED = 50_000;
export type IssueFilterDueValue = (typeof ISSUE_FILTER_DUE_VALUES)[number];
export type IssueFilterAgeValue = (typeof ISSUE_FILTER_AGE_VALUES)[number];
export type IssueFilterCycleKeyword = (typeof ISSUE_FILTER_CYCLE_KEYWORDS)[number];
export type IssueFilterRelationValue = (typeof ISSUE_FILTER_RELATION_VALUES)[number];

/**
 * A custom date range of the due date, created and updated (#706): `2026-01-01..2026-01-31`, both days included, either
 * side open (`2026-01-01..`, `..2026-01-31`).
 */
export type IssueFilterDateRange = { from: string | null; to: string | null };

const RANGE_PATTERN = /^([1-9]\d{3}-\d{2}-\d{2})?\.\.([1-9]\d{3}-\d{2}-\d{2})?$/;

const isCalendarDate = (date: string) => !Number.isNaN(Date.parse(date)) && addDays(date, 0) === date;

/** The two ends of a range value, or `null` when the text is none: no end at all, not a day, or an end before its start. */
export function parseIssueFilterDateRange(value: string): IssueFilterDateRange | null {
  const found = RANGE_PATTERN.exec(value);
  if (!found) return null;
  const from = found[1] ?? null;
  const to = found[2] ?? null;
  if (from === null && to === null) return null;
  if ((from !== null && !isCalendarDate(from)) || (to !== null && !isCalendarDate(to))) return null;
  if (from !== null && to !== null && to < from) return null;
  return { from, to };
}

/** The value that says a range. */
export function issueFilterDateRangeValue({ from, to }: IssueFilterDateRange): string {
  return `${from ?? ''}..${to ?? ''}`;
}

const dateRangeSchema = z
  .string()
  .max(22)
  .refine(
    (value) => parseIssueFilterDateRange(value) !== null,
    'Not a date range: use 2026-01-01..2026-01-31, with one side left out for an open end',
  );

/** A value of the estimate field: the stored number, written as text like every other value of a filter. */
const estimateValueSchema = z
  .string()
  .regex(/^[1-9]\d{0,2}$/)
  .refine((value) => Number(value) <= ESTIMATE_MAX, 'Not an estimate');

const contentValueSchema = lengthBetween(z.string(), 1, ISSUE_FILTER_CONTENT_MAX_LENGTH).refine(
  (value) => value.trim().length > 0,
  'Nothing to look for',
);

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

/** At most this many conditions in a filter, those in its groups included. */
export const MAX_ISSUE_FILTER_CONDITIONS = 20;
/** At most this many groups in a filter, the groups in groups included. */
export const MAX_ISSUE_FILTER_GROUPS = 10;
/** How deep groups go: a filter, its groups and their groups. */
export const MAX_ISSUE_FILTER_DEPTH = 3;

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

const version2Conditions = [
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
  emptyCondition('due_date'),
  emptyCondition('created'),
  emptyCondition('updated'),
] as const;

const version2ConditionSchema = z.union([
  ...version2Conditions,
  valueCondition('due_date', z.enum(ISSUE_FILTER_DUE_VALUES)),
  valueCondition('created', z.enum(ISSUE_FILTER_AGE_VALUES)),
  valueCondition('updated', z.enum(ISSUE_FILTER_AGE_VALUES)),
]);

/**
 * One condition. The values depend on the field: statuses, priorities, label IDs, project IDs, creator IDs, team IDs,
 * milestone IDs, parent issue IDs, team status IDs, estimates (the numbers as text), and for the assignee user IDs with
 * `null` for "Unassigned". The due date takes `overdue` and `due_this_week`, created, updated and completed `last_24h`,
 * `last_7d` and `last_30d`, all four a date range (`parseIssueFilterDateRange`), the cycle `current`, `upcoming` or a
 * cycle's ID, the relation `ISSUE_FILTER_RELATION_VALUES`, the subscriber `me`, and the content the texts to look for
 * in the title and the description, without regard to case and accents, and the SLA `ISSUE_FILTER_SLA_VALUES`.
 * `is_empty` and `is_not_empty` carry no `values`
 * key. They are valid on every field: a status, a priority, a project, a team, a creator, a creation time and an update
 * time are always set, so there `is_empty` matches nothing and `is_not_empty` everything, and so for the subscriber; for
 * the due date, the cycle, the milestone, the parent and the estimate they are "none", for the completion date "not
 * completed", for the content "no description", for the relation "no relation" and for the SLA "no SLA".
 */
export const issueFilterConditionSchema = z.union([
  ...version2Conditions,
  valueCondition('due_date', z.union([z.enum(ISSUE_FILTER_DUE_VALUES), dateRangeSchema])),
  valueCondition('created', z.union([z.enum(ISSUE_FILTER_AGE_VALUES), dateRangeSchema])),
  valueCondition('updated', z.union([z.enum(ISSUE_FILTER_AGE_VALUES), dateRangeSchema])),
  valueCondition('team', uuidSchema),
  emptyCondition('team'),
  valueCondition('milestone', uuidSchema),
  emptyCondition('milestone'),
  valueCondition('parent', uuidSchema),
  emptyCondition('parent'),
  valueCondition('relation', z.enum(ISSUE_FILTER_RELATION_VALUES)),
  emptyCondition('relation'),
  valueCondition('team_status', uuidSchema),
  emptyCondition('team_status'),
  valueCondition('estimate', estimateValueSchema),
  emptyCondition('estimate'),
  valueCondition('subscriber', z.enum(ISSUE_FILTER_SUBSCRIBER_VALUES)),
  emptyCondition('subscriber'),
  valueCondition('content', contentValueSchema),
  emptyCondition('content'),
  valueCondition('completed', z.union([z.enum(ISSUE_FILTER_AGE_VALUES), dateRangeSchema])),
  emptyCondition('completed'),
  valueCondition('sla', z.enum(ISSUE_FILTER_SLA_VALUES)),
  emptyCondition('sla'),
]);
export type IssueFilterCondition = z.infer<typeof issueFilterConditionSchema>;

/** A part of a filter in brackets (#706): its own `match` over its conditions and groups. */
export type IssueFilterGroup = {
  match: IssueFilterMatch;
  conditions: IssueFilterCondition[];
  groups?: IssueFilterGroup[] | undefined;
};

/** A filter: the outermost group and the version of its shape. */
export type IssueFilter = IssueFilterGroup & {
  version: typeof ISSUE_FILTER_VERSION | typeof ISSUE_FILTER_NESTED_VERSION;
};

const groupShape = {
  match: issueFilterMatchSchema,
  conditions: z.array(issueFilterConditionSchema).max(MAX_ISSUE_FILTER_CONDITIONS),
};
// Written out level by level, not recursive: the depth is a limit of the shape, and the OpenAPI schema stays finite.
const innerGroupSchema = z.strictObject(groupShape);

/** A group of a filter, with groups of its own. */
export const issueFilterGroupSchema = z.strictObject({
  ...groupShape,
  groups: z.array(innerGroupSchema).max(MAX_ISSUE_FILTER_GROUPS).optional(),
});

/** How many conditions and groups a filter has, all levels together. */
export function issueFilterSize(group: IssueFilterGroup): { conditions: number; groups: number } {
  let conditions = group.conditions.length;
  let groups = 0;
  for (const child of group.groups ?? []) {
    const size = issueFilterSize(child);
    conditions += size.conditions;
    groups += size.groups + 1;
  }
  return { conditions, groups };
}

const version2FilterSchema = z.strictObject({
  version: z.literal(ISSUE_FILTER_VERSION),
  match: issueFilterMatchSchema,
  conditions: z.array(version2ConditionSchema).max(MAX_ISSUE_FILTER_CONDITIONS),
});

const version3FilterSchema = z
  .strictObject({
    version: z.literal(ISSUE_FILTER_NESTED_VERSION),
    ...groupShape,
    groups: z.array(issueFilterGroupSchema).max(MAX_ISSUE_FILTER_GROUPS).optional(),
  })
  .superRefine((filter, context) => {
    const size = issueFilterSize(filter);
    if (size.conditions > MAX_ISSUE_FILTER_CONDITIONS) {
      context.addIssue({
        code: 'custom',
        path: ['conditions'],
        message: `At most ${MAX_ISSUE_FILTER_CONDITIONS} conditions, groups included`,
      });
    }
    if (size.groups > MAX_ISSUE_FILTER_GROUPS) {
      context.addIssue({ code: 'custom', path: ['groups'], message: `At most ${MAX_ISSUE_FILTER_GROUPS} groups` });
    }
  });

/**
 * The filter as it is stored (`saved_view.filters`) and sent. `version` tells it from the MVP shape.
 *
 * Typed as `IssueFilter`, one type for both versions: the code reads them the same way. What each version may hold is
 * checked here when a filter is parsed, and `normalizeIssueFilter` picks the version that can hold what it writes.
 */
export const issueFilterSchema = z.discriminatedUnion('version', [
  version2FilterSchema,
  version3FilterSchema,
]) as unknown as z.ZodType<IssueFilter, IssueFilter>;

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
  /** Read by the relation field only: without it an issue has no relation. */
  id?: string;
  /** No milestone and no parent issue when absent. */
  milestone_id?: string | null;
  parent_id?: string | null;
  /** The team's status, no estimate, no completion date and an empty title and description when absent. */
  status_id?: string | null;
  estimate?: number | null;
  completed_at?: string | null;
  /** No SLA when absent. */
  sla_started_at?: string | null;
  sla_breaches_at?: string | null;
  sla_completed_at?: string | null;
  title?: string;
  description?: string;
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
  /** The zone `today` was read in: a date range of `created` and `updated` counts its days there. */
  timeZone: string;
  /** The person's date, in their time zone: what "overdue" and "due this week" count from. */
  today: string;
  /** The Monday and the Sunday of the week `today` is in. */
  weekStart: string;
  weekEnd: string;
  /** Today in UTC: cycles start and end on whole days in UTC (P1), so `current` and `upcoming` read it. */
  utcToday: string;
  /** The instant itself, as a timestamp: what the state of an SLA is read at. */
  now: string;
  /** The oldest creation or update time that is still in each window, as a timestamp (`Z`, three digits). */
  since: Readonly<Record<IssueFilterAgeValue, string>>;
};

/** The clock for an instant and a time zone (UTC when none is given). Throws a `RangeError` for a name `Intl` doesn't know. */
export function issueFilterClock(now: Date = new Date(), timeZone = 'UTC'): IssueFilterClock {
  const today = localDate(now, timeZone);
  const weekStart = onOrBeforeWeekday(today, ISSUE_FILTER_WEEK_START);
  const since = (window: IssueFilterAgeValue) => new Date(now.getTime() - AGE_WINDOW_MS[window]).toISOString();
  return {
    timeZone,
    today,
    weekStart,
    weekEnd: addDays(weekStart, 6),
    utcToday: utcDate(now),
    now: now.toISOString(),
    since: { last_24h: since('last_24h'), last_7d: since('last_7d'), last_30d: since('last_30d') },
  };
}

const MINUTE_MS = 60_000;

/** The first instant of a day on the calendar of a time zone, as a timestamp. A day a zone skipped starts with the next. */
export function startOfDay(date: string, timeZone: string): string {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  // No zone is 36 hours from UTC: the day has not begun at `low` and has at `high`. Halve until a minute apart.
  let low = midnight - 36 * HOUR_MS;
  let high = midnight + 36 * HOUR_MS;
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (localDate(new Date(middle), timeZone) < date) low = middle;
    else high = middle;
  }
  return new Date(high).toISOString();
}

/**
 * A date range as instants, for created and updated: at or after `since` and before `before`, `null` for an open end.
 * The predicate and the SQL of the API both compare with these.
 */
export function issueFilterInstants(
  range: IssueFilterDateRange,
  timeZone: string,
): { since: string | null; before: string | null } {
  return {
    since: range.from === null ? null : startOfDay(range.from, timeZone),
    before: range.to === null || range.to >= '9999-12-31' ? null : startOfDay(addDays(range.to, 1), timeZone),
  };
}

/** The first and the last day of a cycle, as the filter reads a cycle it is not given the row of. */
export type CycleSpan = { readonly starts_on: string; readonly ends_on: string };

/** What a predicate needs besides the issue: the clock, and the dates of a cycle (the cycles of the local copy). */
export type IssueFilterContext = {
  clock: IssueFilterClock;
  /** The dates of a cycle, or `undefined` for one this copy doesn't hold: `current` and `upcoming` don't match it. */
  cycleOf: (cycleId: string) => CycleSpan | undefined;
  /** The team of a project. Without it the team field matches nothing. */
  teamOf?: (projectId: string) => string | undefined;
  /** Whether the issue has the relation, counting only issues the person sees. Without it an issue has none. */
  hasRelation?: (issue: FilterableIssue, relation: IssueFilterRelationValue) => boolean;
  /** Whether the person reading the filter is subscribed to the issue. Without it they are to none. */
  isSubscribed?: (issue: FilterableIssue) => boolean;
};

/** Now, in UTC, with no cycles known: for a filter with no date or cycle condition, and for tests that don't care. */
function defaultContext(): IssueFilterContext {
  return { clock: issueFilterClock(), cycleOf: () => undefined };
}

/** Whether a condition filters anything: one that wants values and has none is left out (the MVP rule: empty filters nothing). */
function isEffective(condition: IssueFilterCondition): boolean {
  return !('values' in condition) || condition.values.length > 0;
}

/** Whether the filter has a condition that narrows the issues, in it or in one of its groups. */
export function isIssueFilterActive(filter: IssueFilterGroup): boolean {
  return filter.conditions.some(isEffective) || (filter.groups ?? []).some(isIssueFilterActive);
}

/** Every condition of a filter, those of its groups included. */
export function issueFilterConditions(group: IssueFilterGroup): IssueFilterCondition[] {
  return [...group.conditions, ...(group.groups ?? []).flatMap(issueFilterConditions)];
}

type Test = (issue: FilterableIssue) => boolean;
type LabelTest = (issue: FilterableIssue, labelIds: (issue: FilterableIssue) => readonly string[]) => boolean;
type Condition<F extends IssueFilterField> = IssueFilterCondition & { field: F };

/** The one value of a field an issue has: `null` when it has none. Not for labels, which are many. */
type ScalarField =
  | 'status'
  | 'priority'
  | 'assignee'
  | 'project'
  | 'creator'
  | 'milestone'
  | 'parent'
  | 'team_status'
  | 'estimate';

function scalar(field: ScalarField): (issue: FilterableIssue) => string | null {
  switch (field) {
    case 'milestone':
      return (issue) => issue.milestone_id ?? null;
    case 'parent':
      return (issue) => issue.parent_id ?? null;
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
    case 'team_status':
      return (issue) => issue.status_id ?? null;
    case 'estimate':
      return (issue) => (issue.estimate === null || issue.estimate === undefined ? null : String(issue.estimate));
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

function scalarTests(condition: IssueFilterCondition & { field: ScalarField }): FieldTests {
  const read = scalar(condition.field);
  const wanted = new Set<string | null>(valuesOf(condition));
  return { holds: (issue) => wanted.has(read(issue)), isEmpty: (issue) => read(issue) === null };
}

function rangesOf(condition: IssueFilterCondition): IssueFilterDateRange[] {
  return valuesOf(condition).flatMap((value) => {
    const range = value === null ? null : parseIssueFilterDateRange(value);
    return range ? [range] : [];
  });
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
  for (const { from, to } of rangesOf(condition)) {
    parts.push(
      (issue) =>
        issue.due_date !== null && (from === null || issue.due_date >= from) && (to === null || issue.due_date <= to),
    );
  }
  return { holds: (issue) => parts.some((part) => part(issue)), isEmpty: (issue) => issue.due_date === null };
}

function ageTests(
  condition: Condition<'created' | 'updated' | 'completed'>,
  { clock }: IssueFilterContext,
): FieldTests {
  const read: (issue: FilterableIssue) => string | null =
    condition.field === 'created'
      ? (issue) => issue.created_at
      : condition.field === 'updated'
        ? (issue) => issue.updated_at
        : (issue) => issue.completed_at ?? null;
  // Windows are nested, so any of them is the widest one: the oldest cutoff.
  const cutoffs = valuesOf(condition).flatMap((value) => clock.since[value as IssueFilterAgeValue] ?? []);
  const [oldest = '9999'] = cutoffs.toSorted();
  const ranges = rangesOf(condition).map((range) => issueFilterInstants(range, clock.timeZone));
  return {
    holds: (issue) => {
      const at = read(issue);
      return (
        at !== null &&
        (at >= oldest ||
          ranges.some(({ since, before }) => (since === null || at >= since) && (before === null || at < before)))
      );
    },
    isEmpty: (issue) => read(issue) === null,
  };
}

/** The folded texts of an issue, so a list filtered again and again folds each description once. */
type FoldedContent = { title: string; description: string; foldedTitle: string; foldedDescription: string };
const foldedContent = new WeakMap<FilterableIssue, FoldedContent>();

function contentOf(issue: FilterableIssue): FoldedContent {
  const title = issue.title ?? '';
  const description = issue.description ?? '';
  const known = foldedContent.get(issue);
  // A row may be changed in place: the texts it has now are what counts.
  if (known && known.title === title && known.description === description) return known;
  const next = {
    title,
    description,
    foldedTitle: fold(title),
    foldedDescription: fold(description.slice(0, ISSUE_FILTER_CONTENT_SEARCHED)),
  };
  foldedContent.set(issue, next);
  return next;
}

function contentTests(condition: Condition<'content'>): FieldTests {
  const wanted = (valuesOf(condition) as readonly string[]).map(fold);
  return {
    holds: (issue) => {
      const { foldedTitle, foldedDescription } = contentOf(issue);
      return wanted.some((text) => foldedTitle.includes(text) || foldedDescription.includes(text));
    },
    isEmpty: (issue) => !/[^ \t\n\r]/.test(issue.description ?? ''),
  };
}

function slaTests(condition: Condition<'sla'>, { clock }: IssueFilterContext): FieldTests {
  const wanted = new Set<string>(valuesOf(condition) as readonly string[]);
  const now = Date.parse(clock.now);
  const stateOf = (issue: FilterableIssue) =>
    slaStateOf(
      {
        sla_started_at: issue.sla_started_at ?? null,
        sla_breaches_at: issue.sla_breaches_at ?? null,
        sla_completed_at: issue.sla_completed_at ?? null,
      },
      now,
    )?.state;
  return {
    holds: (issue) => {
      const state = stateOf(issue);
      return state !== undefined && wanted.has(state);
    },
    isEmpty: (issue) => stateOf(issue) === undefined,
  };
}

function subscriberTests({ isSubscribed }: IssueFilterContext): FieldTests {
  return { holds: (issue) => isSubscribed?.(issue) === true, isEmpty: never };
}

function teamTests(condition: Condition<'team'>, { teamOf }: IssueFilterContext): FieldTests {
  const wanted = new Set<string>(valuesOf(condition) as readonly string[]);
  return {
    holds: (issue) => {
      const team = teamOf?.(issue.project_id);
      return team !== undefined && wanted.has(team);
    },
    isEmpty: never,
  };
}

function relationTests(condition: Condition<'relation'>, { hasRelation }: IssueFilterContext): FieldTests {
  const values = valuesOf(condition) as readonly IssueFilterRelationValue[];
  return {
    holds: (issue) => values.some((value) => hasRelation?.(issue, value) === true),
    isEmpty: (issue) => !ISSUE_FILTER_RELATION_VALUES.some((value) => hasRelation?.(issue, value) === true),
  };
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
    case 'milestone':
    case 'parent':
    case 'team_status':
    case 'estimate':
      return scalarTests(condition as IssueFilterCondition & { field: ScalarField });
    case 'content':
      return contentTests(condition as Condition<'content'>);
    case 'subscriber':
      return subscriberTests(context);
    case 'sla':
      return slaTests(condition as Condition<'sla'>, context);
    case 'team':
      return teamTests(condition as Condition<'team'>, context);
    case 'relation':
      return relationTests(condition as Condition<'relation'>, context);
    case 'due_date':
      return dueTests(condition as Condition<'due_date'>, context);
    case 'created':
    case 'updated':
    case 'completed':
      return ageTests(condition as Condition<'created' | 'updated' | 'completed'>, context);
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

/** The predicate of one level of a filter, or `null` when nothing in it narrows the issues. */
function compileGroup(group: IssueFilterGroup, when: IssueFilterContext): IssueFilterPredicate | null {
  const own: Test[] = [];
  const labels: LabelTest[] = [];
  const nested: IssueFilterPredicate[] = [];
  for (const condition of group.conditions) {
    if (!isEffective(condition)) continue;
    if (condition.field === 'label') labels.push(labelTest(condition));
    else own.push(operatorTest(condition, when));
  }
  for (const child of group.groups ?? []) {
    const test = compileGroup(child, when);
    if (test) nested.push(test);
  }
  // The issue's own fields first, then its labels, then the groups.
  const tests: IssueFilterPredicate[] = [...own, ...labels, ...nested];
  if (tests.length === 0) return null;
  return group.match === 'any'
    ? (issue, labelIds) => tests.some((test) => test(issue, labelIds))
    : (issue, labelIds) => tests.every((test) => test(issue, labelIds));
}

/**
 * The predicate of a filter, made once and run over many issues (the sets are built here, not per issue).
 *
 * - No effective condition keeps every issue, under `all` and under `any` alike. A group with none is left out.
 * - `labelIds` is read only for an issue that reaches a label condition: the conditions on the issue's own fields run
 *   first, and a result they already decide never looks at labels. A list with no label condition never calls it.
 * - `context` is "now", the person's time zone, the cycles, teams, relations and subscriptions (see
 *   `IssueFilterContext`). Without it the filter reads the current time in UTC and knows none of those, so `current`,
 *   `upcoming`, the team, the relation and the subscriber match nothing.
 */
export function compileIssueFilter(filter: IssueFilterGroup, context?: IssueFilterContext): IssueFilterPredicate {
  return compileGroup(filter, context ?? defaultContext()) ?? (() => true);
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
  completed: ISSUE_FILTER_AGE_VALUES,
  relation: ISSUE_FILTER_RELATION_VALUES,
  sla: ISSUE_FILTER_SLA_VALUES,
};

function valuesOrdered(field: IssueFilterField, values: readonly (string | null)[]): (string | null)[] {
  const unique = [...new Set(values)];
  if (field === 'estimate') return unique.sort((a, b) => Number(a) - Number(b));
  const order = VALUE_ORDER[field];
  if (!order) return unique;
  const rank = (value: string | null) => {
    const index = value === null ? -1 : order.indexOf(value);
    return index < 0 ? order.length : index;
  };
  return unique.sort((a, b) => rank(a) - rank(b));
}

/** Whether a condition can only be said in version 3: a field of #706 or #775, or a date range. */
function needsVersion3(condition: IssueFilterCondition): boolean {
  switch (condition.field) {
    case 'team':
    case 'milestone':
    case 'parent':
    case 'relation':
    case 'team_status':
    case 'estimate':
    case 'subscriber':
    case 'content':
    case 'completed':
    case 'sla':
      return true;
    case 'due_date':
    case 'created':
    case 'updated':
      return 'values' in condition && condition.values.some((value) => value.includes('..'));
    default:
      return false;
  }
}

/** The version a filter is written as: 2 while version 2 can say it, so that older clients and scripts keep reading it. */
export function issueFilterVersionOf(group: IssueFilterGroup): IssueFilter['version'] {
  return group.groups?.length || group.conditions.some(needsVersion3)
    ? ISSUE_FILTER_NESTED_VERSION
    : ISSUE_FILTER_VERSION;
}

/** One level in canonical form, or `null` when nothing is left in it. */
function normalizeGroup(group: IssueFilterGroup): IssueFilterGroup | null {
  const seen = new Set<string>();
  const conditions: IssueFilterCondition[] = [];
  for (const condition of group.conditions) {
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
  const groups: IssueFilterGroup[] = [];
  for (const child of group.groups ?? []) {
    const next = normalizeGroup(child);
    if (!next) continue;
    const key = `(${issueFilterGroupKey(next)})`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(next);
  }
  const count = conditions.length + groups.length;
  if (count === 0) return null;
  return { match: count > 1 ? group.match : 'all', conditions, ...(groups.length > 0 ? { groups } : {}) };
}

/**
 * The same filter in canonical form, so equal filters compare equal: values once each (statuses and priorities in
 * workflow order), conditions that filter nothing, repeated conditions and empty groups left out, `match` `all` where
 * there is at most one thing to match (it makes no difference then), and the lowest version that can say it. The order
 * of the conditions and groups is kept.
 */
export function normalizeIssueFilter(filter: IssueFilterGroup): IssueFilter {
  const root = normalizeGroup(filter) ?? { match: 'all' as const, conditions: [] };
  return { version: issueFilterVersionOf(root), ...root };
}

function issueFilterConditionKey(condition: IssueFilterCondition): string {
  const values = 'values' in condition ? condition.values.map((value) => value ?? '').join(',') : '';
  return `${condition.field}:${condition.op}:${values}`;
}

function issueFilterGroupKey({ match, conditions, groups = [] }: IssueFilterGroup): string {
  const parts = [...conditions.map(issueFilterConditionKey), ...groups.map((g) => `(${issueFilterGroupKey(g)})`)];
  return `${match}|${parts.join('|')}`;
}

/** A stable text for a filter, used as a cache key: the same filter always gives the same text. */
export function issueFilterKey(filter: IssueFilterGroup): string {
  return issueFilterGroupKey(normalizeIssueFilter(filter));
}

/** A stored `saved_view.filters`, either shape, as a v2 filter. */
export function storedFiltersToIssueFilter(stored: IssueFilter | LegacySavedViewFilters): IssueFilter {
  return 'version' in stored ? stored : fromLegacyFilters(stored);
}
