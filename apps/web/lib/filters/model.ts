/**
 * The filter model (F11, #198): which issues a list or a board shows. Pure data and functions, no React and no store, so
 * the same predicate serves the project list, a team's list, My issues and the board, and each part is tested alone.
 *
 * Filters combine with AND across fields and OR within a field (F11 step 2): `status: [todo, done]` and
 * `priority: [urgent]` keeps the urgent issues that are Todo or Done. An empty field filters nothing.
 */
import { type IssuePriority, type IssueStatus, issuePrioritySchema, issueStatusSchema } from '@thrustq/shared';

/** The five fields of the filters panel, in the order the panel and the chips list them. */
export const FILTER_FIELDS = ['status', 'priority', 'label', 'assignee', 'project'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The value of the assignee filter that matches the issues nobody is assigned to. */
export const NO_ASSIGNEE = 'none';

export type IssueFilters = {
  /** In workflow order, no repeats. */
  readonly status: readonly IssueStatus[];
  /** Highest first, no repeats. */
  readonly priority: readonly IssuePriority[];
  /** Label IDs. */
  readonly label: readonly string[];
  /** User IDs, or `NO_ASSIGNEE`. */
  readonly assignee: readonly string[];
  /** Project IDs. */
  readonly project: readonly string[];
};

export const EMPTY_FILTERS: IssueFilters = Object.freeze({
  status: [],
  priority: [],
  label: [],
  assignee: [],
  project: [],
});

/** The part of an issue the predicate reads. */
export type FilterableIssue = {
  status: IssueStatus;
  priority: IssuePriority;
  assignee_id: string | null;
  project_id: string;
};

/** How many values are selected across the fields: the number on the Filter toggle. */
export function filterCount(filters: IssueFilters): number {
  return FILTER_FIELDS.reduce((sum, field) => sum + filters[field].length, 0);
}

/** Whether any filter is set. */
export function isFiltering(filters: IssueFilters): boolean {
  return FILTER_FIELDS.some((field) => filters[field].length > 0);
}

/** Whether the filters need each issue's labels, which cost a lookup per issue the others don't. */
export function usesLabels(filters: IssueFilters): boolean {
  return filters.label.length > 0;
}

/**
 * The predicate. `labelIds` is read only when a label filter is set (and only for issues the other fields kept), so a
 * list with no label filter never looks at labels.
 */
export function matchesFilters(
  issue: FilterableIssue,
  filters: IssueFilters,
  labelIds: (issue: FilterableIssue) => readonly string[],
): boolean {
  if (filters.status.length > 0 && !filters.status.includes(issue.status)) return false;
  if (filters.priority.length > 0 && !filters.priority.includes(issue.priority)) return false;
  if (filters.assignee.length > 0 && !filters.assignee.includes(issue.assignee_id ?? NO_ASSIGNEE)) return false;
  if (filters.project.length > 0 && !filters.project.includes(issue.project_id)) return false;
  if (filters.label.length > 0) {
    const own = labelIds(issue);
    return filters.label.some((id) => own.includes(id));
  }
  return true;
}

/** A stable text for the filters, used as a cache key: the same filters always give the same text. */
export function filtersKey(filters: IssueFilters): string {
  return FILTER_FIELDS.map((field) => filters[field].join(',')).join('|');
}

/** Same values in each field, which is the same filters once they are in canonical order. */
export function sameFilters(a: IssueFilters, b: IssueFilters): boolean {
  return filtersKey(a) === filtersKey(b);
}

const statusOrder = issueStatusSchema.options as readonly IssueStatus[];
const priorityOrder = issuePrioritySchema.options as readonly IssuePriority[];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (value: string) => uuidPattern.test(value);

/** Each value once, in `order` where there is one (statuses, priorities), as given otherwise. */
function canonical<T extends string>(values: readonly T[], order?: readonly T[]): T[] {
  const unique = [...new Set(values)];
  if (!order) return unique;
  return unique.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** The URL parameters are the field names: `?status=todo,in_progress&priority=urgent`. */
type ParamsReader = { getAll(name: string): string[] };

function values(params: ParamsReader, field: FilterField): string[] {
  // `?status=todo&status=done` and `?status=todo,done` read the same.
  return params.getAll(field).flatMap((value) => value.split(','));
}

/**
 * The filters in a URL's search parameters. Values this build doesn't know (a status that was renamed, a malformed
 * ID, a link somebody edited) are dropped rather than failing the page; the rest still applies. `fields` limits which
 * fields a page honours: a project's list has no project filter and My issues no assignee filter, so a link carrying
 * one doesn't hide issues behind a chip the page can't show.
 */
export function parseFilters(params: ParamsReader, fields: readonly FilterField[] = FILTER_FIELDS): IssueFilters {
  const on = (field: FilterField) => fields.includes(field);
  const status = on('status')
    ? values(params, 'status').filter((v): v is IssueStatus => statusOrder.includes(v as never))
    : [];
  const priority = on('priority')
    ? values(params, 'priority').filter((v): v is IssuePriority => priorityOrder.includes(v as never))
    : [];
  return {
    status: canonical(status, statusOrder),
    priority: canonical(priority, priorityOrder),
    label: on('label') ? canonical(values(params, 'label').filter(isId)) : [],
    assignee: on('assignee') ? canonical(values(params, 'assignee').filter((v) => v === NO_ASSIGNEE || isId(v))) : [],
    project: on('project') ? canonical(values(params, 'project').filter(isId)) : [],
  };
}

/**
 * The URL's search parameters with the filters written into them: every filter parameter is replaced, anything else in
 * `base` (`?first-run`) stays. A field with no value leaves no parameter, so unfiltered pages keep their plain address.
 */
export function writeFilters(base: URLSearchParams | string, filters: IssueFilters): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const field of FILTER_FIELDS) {
    params.delete(field);
    if (filters[field].length > 0) params.set(field, filters[field].join(','));
  }
  return params;
}

/** The filters with `value` added to a field, or removed when it is there already (a checkmark in the panel). */
export function toggleFilterValue(filters: IssueFilters, field: FilterField, value: string): IssueFilters {
  const current = filters[field] as readonly string[];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return setFilterValues(filters, field, next);
}

/** The filters with one field replaced. Values are put in canonical order and repeats dropped. */
export function setFilterValues(filters: IssueFilters, field: FilterField, next: readonly string[]): IssueFilters {
  const order = field === 'status' ? statusOrder : field === 'priority' ? priorityOrder : undefined;
  return { ...filters, [field]: canonical(next, order as readonly string[] | undefined) } as IssueFilters;
}

/** The filters with one field emptied: the × on its chip. */
export function clearFilterField(filters: IssueFilters, field: FilterField): IssueFilters {
  return filters[field].length === 0 ? filters : { ...filters, [field]: [] };
}
