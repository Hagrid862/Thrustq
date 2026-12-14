// The issue filter model, version 2 (post-MVP roadmap P4, #420): which issues a list, a board or a saved view shows.
// Pure data and functions, no React and no store, so the web app and (#428) the issue API read one definition.
//
// A filter is `match` (`all` or `any`) and a flat list of conditions. A condition is a field, an operator and values.
// There are no nested groups. An MVP filter (#198, one array per field, AND across fields, OR within one) is the same
// thing as `match: all` with one `is_any_of` condition per field: `fromLegacyFilters` reads it, and nothing writes it.
import { z } from 'zod';
import { type IssuePriority, issuePrioritySchema } from './issue-priority.js';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';
import { uniqueList, uuidSchema } from './sync/types.js';

/** The `version` of the stored shape. A shape an older client can't read gets a new number. */
export const ISSUE_FILTER_VERSION = 2;

/** The fields a condition can name, in the order the filters panel lists them. */
export const ISSUE_FILTER_FIELDS = ['status', 'priority', 'label', 'assignee', 'project'] as const;
export type IssueFilterField = (typeof ISSUE_FILTER_FIELDS)[number];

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

/** At most this many conditions in a filter. The panel offers five fields, so this is room to spare, not a feature. */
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
 * One condition. The values depend on the field: statuses, priorities, label IDs, project IDs, and for the assignee user
 * IDs with `null` for "Unassigned". `is_empty` and `is_not_empty` carry no `values` key. They are valid on every field:
 * a status, a priority and a project are always set, so there `is_empty` matches nothing and `is_not_empty` everything.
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
  valueCondition('project', uuidSchema),
  emptyCondition('project'),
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
};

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

/** The one value of a field an issue has: `null` when it has none. Not for labels, which are many. */
function scalar(field: Exclude<IssueFilterField, 'label'>): (issue: FilterableIssue) => string | null {
  switch (field) {
    case 'status':
      return (issue) => issue.status;
    case 'priority':
      return (issue) => issue.priority;
    case 'assignee':
      return (issue) => issue.assignee_id;
    case 'project':
      return (issue) => issue.project_id;
  }
}

function scalarTest(condition: IssueFilterCondition & { field: Exclude<IssueFilterField, 'label'> }): Test {
  const read = scalar(condition.field);
  switch (condition.op) {
    case 'is_any_of': {
      const wanted = new Set<string | null>(condition.values);
      return (issue) => wanted.has(read(issue));
    }
    case 'is_none_of': {
      const unwanted = new Set<string | null>(condition.values);
      return (issue) => !unwanted.has(read(issue));
    }
    case 'is_empty':
      return (issue) => read(issue) === null;
    case 'is_not_empty':
      return (issue) => read(issue) !== null;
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
 */
export function compileIssueFilter(filter: IssueFilter): IssueFilterPredicate {
  const own: Test[] = [];
  const labels: LabelTest[] = [];
  for (const condition of filter.conditions) {
    if (!isEffective(condition)) continue;
    if (condition.field === 'label') labels.push(labelTest(condition));
    else own.push(scalarTest(condition));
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
): boolean {
  return compileIssueFilter(filter)(issue, labelIds);
}

const statusOrder = issueStatusSchema.options as readonly string[];
const priorityOrder = issuePrioritySchema.options as readonly string[];

function valuesOrdered(field: IssueFilterField, values: readonly (string | null)[]): (string | null)[] {
  const unique = [...new Set(values)];
  const order = field === 'status' ? statusOrder : field === 'priority' ? priorityOrder : undefined;
  if (!order) return unique;
  return unique.sort((a, b) => order.indexOf(a as string) - order.indexOf(b as string));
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
