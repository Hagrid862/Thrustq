/**
 * The filter model (F11, #198; v2 in #420, post-MVP roadmap P4): which issues a list or a board shows. Pure data and
 * functions, no React and no store, so the same predicate serves the project list, a team's list, My issues and the
 * board, and each part is tested alone.
 *
 * A filter is `match` (`all` or `any`), a list of conditions and groups (#706), defined in `@thrustq/shared` so the
 * issue API reads the same one. The panel's sections edit the conditions of the outermost level; the groups are edited
 * in the groups dialog (`filter-groups-dialog.tsx`). What the MVP filters did is one shape of it: `match: all` and one `is_any_of` condition per field, which is
 * how the filters panel still writes them: `status: [todo, done]` and `priority: [urgent]` keeps the urgent issues that
 * are Todo or Done. An empty field filters nothing.
 */
import {
  compileIssueFilter,
  EMPTY_ISSUE_FILTER,
  ESTIMATE_MAX,
  type FilterableIssue,
  ISSUE_FILTER_AGE_VALUES,
  ISSUE_FILTER_CONTENT_MAX_LENGTH,
  ISSUE_FILTER_CYCLE_KEYWORDS,
  ISSUE_FILTER_DUE_VALUES,
  ISSUE_FILTER_FIELDS,
  ISSUE_FILTER_RELATION_VALUES,
  ISSUE_FILTER_SLA_VALUES,
  ISSUE_FILTER_SUBSCRIBER_VALUES,
  type IssueFilter,
  type IssueFilterCondition,
  type IssueFilterContext,
  type IssueFilterDateRange,
  type IssueFilterField,
  type IssueFilterGroup,
  type IssueFilterOperator,
  type IssuePriority,
  type IssueStatus,
  isIssueFilterActive,
  issueFilterConditions,
  issueFilterDateRangeValue,
  issueFilterGroupSchema,
  issueFilterKey,
  issuePrioritySchema,
  issueStatusSchema,
  matchesIssueFilter,
  normalizeIssueFilter,
  parseIssueFilterDateRange,
} from '@thrustq/shared';

export type { FilterableIssue, IssueFilterGroup };

/** The fields of the filters panel, in the order the panel and the chips list them: the MVP's five, #433's and #706's. */
export const FILTER_FIELDS = ISSUE_FILTER_FIELDS;
export type FilterField = IssueFilterField;

/**
 * The fields the MVP's address wrote as a parameter of their own (`?status=todo&label=<id>`). Links written then still
 * open, and a link written now keeps to this form for them. The fields of #433 are `f` parameters only, so no page's own
 * parameter (`layout`, `edited`, a future `cycle`) can be read as a filter.
 */
const PLAIN_FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];

/** The value of the assignee filter that matches the issues nobody is assigned to (the stored one is `null`). */
export const NO_ASSIGNEE = 'none';

/**
 * The value of the label filter that matches the issues with no label. Stored as the condition `is_empty` (labels are
 * IDs, there is no `null` among them), and `is_not_empty` under "is not".
 */
export const NO_LABEL = 'none';

/** The same for the cycle ("No cycle", `is_empty`) and the due date ("No due date", `is_empty`). */
export const NO_CYCLE = 'none';
export const NO_DUE_DATE = 'none';

/** And for the milestone, the parent issue and the relations (#706). */
export const NO_MILESTONE = 'none';
export const NO_PARENT = 'none';
export const NO_RELATION = 'none';

/** The "is" and "is not" switch of a panel section: `is_any_of` and `is_none_of` in the stored filter. */
export type SectionOperator = 'is' | 'is_not';

/** The filters of a page. `match` and `conditions` as in `@thrustq/shared`. */
export type IssueFilters = IssueFilter;

export const EMPTY_FILTERS: IssueFilters = EMPTY_ISSUE_FILTER;

/** The values a condition names as the web reads them: the IDs, with "Unassigned" as `NO_ASSIGNEE`. None for `is_empty`. */
export function conditionValues(condition: IssueFilterCondition): readonly string[] {
  if (!('values' in condition)) return [];
  return (condition.values as readonly (string | null)[]).map((value) => value ?? NO_ASSIGNEE);
}

/**
 * How many values are selected across the conditions, those in groups included: the number on the Filter toggle. A
 * condition with no values (`is empty`) counts one.
 */
export function filterCount(filters: IssueFilters): number {
  return issueFilterConditions(normalizeIssueFilter(filters)).reduce(
    (sum, condition) => sum + Math.max(1, conditionValues(condition).length),
    0,
  );
}

/** Whether any filter is set. */
export function isFiltering(filters: IssueFilters): boolean {
  return isIssueFilterActive(filters);
}

/**
 * The predicate. `labelIds` is read only when a label condition is reached (see `compileIssueFilter`), so a list with
 * no label filter never looks at labels. To test many issues, `compileFilters` once.
 */
export function matchesFilters(
  issue: FilterableIssue,
  filters: IssueFilters,
  labelIds: (issue: FilterableIssue) => readonly string[],
  context?: IssueFilterContext,
): boolean {
  return matchesIssueFilter(issue, filters, labelIds, context);
}

/**
 * The predicate of the filters, made once to run over many issues. `context` is "now", the person's time zone and the
 * cycles' dates (`filterContext`): without it the date and cycle conditions read UTC and know no cycle.
 */
export const compileFilters = compileIssueFilter;

/** A stable text for the filters, used as a cache key: the same filters always give the same text. */
export function filtersKey(filters: IssueFilters): string {
  return issueFilterKey(filters);
}

/** Same match and conditions, which is the same filters once they are in canonical order. */
export function sameFilters(a: IssueFilters, b: IssueFilters): boolean {
  return filtersKey(a) === filtersKey(b);
}

const statusOrder = issueStatusSchema.options as readonly IssueStatus[];
const priorityOrder = issuePrioritySchema.options as readonly IssuePriority[];

export type DateFilterField = 'due_date' | 'created' | 'updated' | 'completed';

const dueValues: readonly string[] = ISSUE_FILTER_DUE_VALUES;
const ageValues: readonly string[] = ISSUE_FILTER_AGE_VALUES;
const cycleKeywords: readonly string[] = ISSUE_FILTER_CYCLE_KEYWORDS;
const relationValues: readonly string[] = ISSUE_FILTER_RELATION_VALUES;
const subscriberValues: readonly string[] = ISSUE_FILTER_SUBSCRIBER_VALUES;
const slaValues: readonly string[] = ISSUE_FILTER_SLA_VALUES;

/** Whether a value of a date field is a custom range, `2026-01-01..2026-01-31`. */
export const isRange = (value: string) => parseIssueFilterDateRange(value) !== null;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (value: string) => uuidPattern.test(value);

/** The values a field accepts, as the URL spells them. Anything else is dropped. */
function validValue(field: FilterField, value: string): boolean {
  switch (field) {
    case 'status':
      return statusOrder.includes(value as IssueStatus);
    case 'priority':
      return priorityOrder.includes(value as IssuePriority);
    case 'assignee':
      return value === NO_ASSIGNEE || isId(value);
    case 'label':
    case 'project':
    case 'creator':
    case 'team':
    case 'milestone':
    case 'parent':
    case 'team_status':
      return isId(value);
    case 'estimate':
      return /^\d+$/.test(value) && Number(value) <= ESTIMATE_MAX;
    case 'subscriber':
      return subscriberValues.includes(value);
    case 'content':
      return value.trim() !== '' && value.length <= ISSUE_FILTER_CONTENT_MAX_LENGTH;
    case 'relation':
      return relationValues.includes(value);
    case 'sla':
      return slaValues.includes(value);
    case 'cycle':
      return cycleKeywords.includes(value) || isId(value);
    case 'due_date':
      return dueValues.includes(value) || isRange(value);
    case 'created':
    case 'updated':
    case 'completed':
      return ageValues.includes(value) || isRange(value);
  }
}

/** A condition from the values the web uses (`NO_ASSIGNEE` for "Unassigned"); `values` is ignored for `is_empty` and `is_not_empty`. */
export function makeCondition(
  field: FilterField,
  op: IssueFilterOperator,
  values: readonly string[],
): IssueFilterCondition {
  if (op === 'is_empty' || op === 'is_not_empty') return { field, op } as IssueFilterCondition;
  const stored = field === 'assignee' ? values.map((value) => (value === NO_ASSIGNEE ? null : value)) : [...values];
  return { field, op, values: stored } as IssueFilterCondition;
}

const OPERATOR_ORDER: readonly IssueFilterOperator[] = ['is_any_of', 'is_none_of', 'is_empty', 'is_not_empty'];

/**
 * The filters in canonical form: normalized, and the conditions in the panel's field order, with the "is any of" of a
 * field before its other conditions (equal ones keep their order). That is the order the URL writes and reads them in,
 * so a filter and its address are the same filter. Groups keep their order, and their own conditions theirs.
 *
 * `match` is kept as it is, also with fewer than two conditions where it makes no difference (`normalizeIssueFilter`
 * would reset it): the "Match any" switch of the panel is set before the second condition is, and must still be on
 * when that one arrives. Comparing filters (`filtersKey`) and storing them (`toStoredFilters`) normalize it.
 */
function filterOf(
  match: 'all' | 'any',
  conditions: IssueFilterCondition[],
  groups: readonly IssueFilterGroup[] = [],
): IssueFilters {
  const normal = normalizeIssueFilter({ match, conditions, groups: [...groups] });
  const rank = (condition: IssueFilterCondition) =>
    FILTER_FIELDS.indexOf(condition.field) * OPERATOR_ORDER.length + OPERATOR_ORDER.indexOf(condition.op);
  return { ...normal, match, conditions: [...normal.conditions].sort((a, b) => rank(a) - rank(b)) };
}

/**
 * `match: all` filters with one `is any of` condition per field that has values, in the panel's order: what the MVP's
 * filters were, and what the panel writes. `NO_ASSIGNEE` is "Unassigned". Values are put in canonical order.
 */
export function filtersFromFields(
  values: Partial<Record<FilterField, readonly string[]>>,
  match: 'all' | 'any' = 'all',
): IssueFilters {
  const conditions = FILTER_FIELDS.flatMap((field) => {
    const wanted = values[field] ?? [];
    return wanted.length > 0 ? [makeCondition(field, 'is_any_of', wanted)] : [];
  });
  return filterOf(match, conditions);
}

/** A level under "match all" with the conditions of other fields left out; under "match any" it stays whole. */
function restrictGroup(group: IssueFilterGroup, fields: readonly FilterField[]): IssueFilterGroup {
  if (group.match === 'any' && group.conditions.length + (group.groups?.length ?? 0) > 1) return group;
  return {
    match: group.match,
    conditions: group.conditions.filter((condition) => fields.includes(condition.field)),
    ...(group.groups ? { groups: group.groups.map((child) => restrictGroup(child, fields)) } : {}),
  };
}

/**
 * The filters with the conditions of the fields this page doesn't honour left out, in canonical form. Only under
 * `match: all`: there a condition the page can't show would hide issues behind a chip that isn't there, and leaving it
 * out only widens the result. Under `any` an extra condition can only add issues, and dropping one would narrow the
 * result (`status is Done` or `assignee is me` on a page with no assignee filter must still keep my Todo issue), so all
 * conditions stay. The same holds level by level in the groups.
 */
export function restrictFilters(filters: IssueFilters, fields: readonly FilterField[]): IssueFilters {
  if (filters.match === 'any') return filterOf('any', filters.conditions, filters.groups);
  const groups = (filters.groups ?? []).map((group) => restrictGroup(group, fields));
  return filterOf(
    'all',
    filters.conditions.filter((condition) => fields.includes(condition.field)),
    groups,
  );
}

/**
 * The URL. The MVP wrote one parameter per field, `?status=todo,in_progress&priority=urgent`: that is "is any of", and
 * it is still how v2 writes it, so a link from before opens with the same issues and a link written now opens in a build
 * from before as long as it only uses what the MVP had. Every other condition is an `f` parameter,
 * `f=<field>:<operator>:<values>`, and `match=any` says that any one condition will do (all is the default):
 *
 *     ?status=todo,done&f=label:nin:<id>&f=assignee:empty&match=any
 *
 * Operators: `in` is any of, `nin` is none of, `empty` is empty, `set` is not empty. Unassigned is `none`. A field's
 * first "is any of" is the plain parameter (for the MVP's five fields; the others are always an `f`); a second one, which
 * the panel never makes, is an `f` too. A group (#706) is one `g` parameter each, as JSON: the shape of a group in the
 * stored filter.
 */
export const FILTER_PARAM = 'f';
export const MATCH_PARAM = 'match';
export const GROUP_PARAM = 'g';
/** Every address parameter the filters use, the MVP's per-field ones included, which are read and never written. */
export const FILTER_PARAMS: readonly string[] = [...PLAIN_FIELDS, FILTER_PARAM, MATCH_PARAM, GROUP_PARAM];

const OPERATOR_CODES: Record<IssueFilterOperator, string> = {
  is_any_of: 'in',
  is_none_of: 'nin',
  is_empty: 'empty',
  is_not_empty: 'set',
};
const OPERATORS_BY_CODE = Object.fromEntries(
  Object.entries(OPERATOR_CODES).map(([operator, code]) => [code, operator as IssueFilterOperator]),
);

type ParamsReader = { getAll(name: string): string[] };

/** The content field looks for a text the person typed, which may hold the comma that separates values. */
const toParam = (field: FilterField, value: string) =>
  field === 'content' ? value.replaceAll('%', '%25').replaceAll(',', '%2C') : value;
const fromParam = (field: FilterField, value: string) =>
  field === 'content' ? value.replaceAll('%2C', ',').replaceAll('%25', '%') : value;

/** `?status=todo&status=done` and `?status=todo,done` read the same. */
function splitValues(raw: string): string[] {
  return raw.split(',').filter((value) => value !== '');
}

function legacyConditions(params: ParamsReader): IssueFilterCondition[] {
  const conditions: IssueFilterCondition[] = [];
  for (const field of PLAIN_FIELDS) {
    const values = params
      .getAll(field)
      .flatMap(splitValues)
      .filter((value) => validValue(field, value));
    if (values.length > 0) conditions.push(makeCondition(field, 'is_any_of', values));
  }
  return conditions;
}

function conditionOfParam(raw: string): IssueFilterCondition | undefined {
  const [field, code, rest] = splitParam(raw);
  if (!field || !code) return undefined;
  if (!(FILTER_FIELDS as readonly string[]).includes(field)) return undefined;
  const operator = OPERATORS_BY_CODE[code];
  if (!operator) return undefined;
  const filterField = field as FilterField;
  if (operator === 'is_empty' || operator === 'is_not_empty') return makeCondition(filterField, operator, []);
  const values = splitValues(rest)
    .map((value) => fromParam(filterField, value))
    .filter((value) => validValue(filterField, value));
  return values.length > 0 ? makeCondition(filterField, operator, values) : undefined;
}

/** `a:b:c,d` as `['a', 'b', 'c,d']`: only the first two colons split. */
function splitParam(raw: string): [string, string, string] {
  const first = raw.indexOf(':');
  if (first < 0) return [raw, '', ''];
  const second = raw.indexOf(':', first + 1);
  if (second < 0) return [raw.slice(0, first), raw.slice(first + 1), ''];
  return [raw.slice(0, first), raw.slice(first + 1, second), raw.slice(second + 1)];
}

/**
 * The filters in a URL's search parameters, MVP or v2. Values this build doesn't know (a status that was renamed, a
 * malformed ID, a link somebody edited) are dropped rather than failing the page; the rest still applies. `fields`
 * limits which fields a page honours: a project's list has no project filter and My issues no assignee filter, so a link
 * carrying one doesn't hide issues behind a chip the page can't show.
 */
export function parseFilters(
  params: ParamsReader & { get?(name: string): string | null },
  fields: readonly FilterField[] = FILTER_FIELDS,
): IssueFilters {
  const conditions = [
    ...legacyConditions(params),
    ...params.getAll(FILTER_PARAM).flatMap((raw) => {
      const condition = conditionOfParam(raw);
      return condition ? [condition] : [];
    }),
  ];
  const match = params.getAll(MATCH_PARAM).includes('any') ? 'any' : 'all';
  const groups = params.getAll(GROUP_PARAM).flatMap((raw) => {
    const group = groupOfParam(raw);
    return group ? [group] : [];
  });
  return restrictFilters(filterOf(match, conditions, groups), fields);
}

/** A `g` parameter as a group, or nothing for one this build can't read. */
function groupOfParam(raw: string): IssueFilterGroup | undefined {
  try {
    return issueFilterGroupSchema.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}

/**
 * The URL's search parameters with the filters written into them, as v2: every filter parameter is replaced, anything
 * else in `base` (`?first-run`) stays. No condition leaves no parameter, so unfiltered pages keep their plain address.
 */
export function writeFilters(base: URLSearchParams | string, filters: IssueFilters): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const name of FILTER_PARAMS) params.delete(name);
  const { match, conditions, groups = [] } = filterOf(filters.match, filters.conditions, filters.groups);
  const plain = new Set<FilterField>();
  for (const condition of conditions) {
    const values = conditionValues(condition)
      .map((value) => toParam(condition.field, value))
      .join(',');
    if (condition.op === 'is_any_of' && PLAIN_FIELDS.includes(condition.field) && !plain.has(condition.field)) {
      plain.add(condition.field);
      params.set(condition.field, values);
    } else {
      params.append(FILTER_PARAM, `${condition.field}:${OPERATOR_CODES[condition.op]}${values ? `:${values}` : ''}`);
    }
  }
  for (const group of groups) params.append(GROUP_PARAM, JSON.stringify(group));
  if (match === 'any') params.set(MATCH_PARAM, 'any');
  return params;
}

/** The fields with a "none" row in the panel, which reads `is_empty` and `is_not_empty` as that value. */
const NONE_FIELDS: readonly FilterField[] = [
  'label',
  'assignee',
  'cycle',
  'due_date',
  'milestone',
  'parent',
  'relation',
  'estimate',
  'completed',
  'sla',
];
const hasNoneValue = (field: FilterField) => NONE_FIELDS.includes(field);
/** The one value that is "none" in every field that has such a row. */
const noneValue = (_field: FilterField) => 'none';
/**
 * Fields whose "none" row stands alone: "has label A or has no label" is not one condition that means the same under
 * "match any" and "match all", so checking it unchecks the others and the other way round. The assignee is not one of
 * them: Unassigned is the value `null`, and "Ana or unassigned" is one `is any of`.
 */
const hasExclusiveNone = (field: FilterField) => field !== 'assignee' && hasNoneValue(field);
/** A time field takes one window or range: "last 7 days" and "last 24 hours" together would only be the wider one. */
export const isSingleChoice = (field: FilterField) =>
  field === 'created' || field === 'updated' || field === 'completed';

/** The fields that take a custom range. */
export const isDateField = (field: FilterField): field is DateFilterField =>
  field === 'due_date' || isSingleChoice(field);

/** What a condition is in the panel's terms, or `undefined` for one the panel shows no checkmarks for. */
function sectionOf(
  condition: IssueFilterCondition,
): { operator: SectionOperator; values: readonly string[] } | undefined {
  switch (condition.op) {
    case 'is_any_of':
      return { operator: 'is', values: conditionValues(condition) };
    case 'is_none_of':
      return { operator: 'is_not', values: conditionValues(condition) };
    case 'is_empty':
      return hasNoneValue(condition.field) ? { operator: 'is', values: [noneValue(condition.field)] } : undefined;
    case 'is_not_empty':
      return hasNoneValue(condition.field) ? { operator: 'is_not', values: [noneValue(condition.field)] } : undefined;
  }
}

/**
 * The index of the condition the panel edits for a field: the first one it can show, which is "is any of" (the MVP's
 * only kind), then "is none of", and for the label and the assignee "is empty" and "is not empty", the "No label" and
 * "No assignee" rows. The panel makes at most one condition per field; a link may carry more, and the others keep
 * their chips.
 */
function panelConditionIndex(filters: IssueFilters, field: FilterField): number {
  return filters.conditions.findIndex((condition) => condition.field === field && sectionOf(condition) !== undefined);
}

/** The values the panel shows as checked for a field, and whether they are "is" or "is not". */
function panelSection(
  filters: IssueFilters,
  field: FilterField,
): { operator: SectionOperator; values: readonly string[] } | undefined {
  const condition = filters.conditions[panelConditionIndex(filters, field)];
  return condition && sectionOf(condition);
}

/**
 * The values the panel shows as checked for a field: those of its first condition that has rows. Other conditions of
 * the field ("is empty" on a status, a second "is any of") have chips and no checkmarks.
 */
export function filterValues(filters: IssueFilters, field: FilterField): readonly string[] {
  return panelSection(filters, field)?.values ?? [];
}

/** Whether the panel shows the field as "is" or "is not": `undefined` when it has no condition to show. */
export function filterOperator(filters: IssueFilters, field: FilterField): SectionOperator | undefined {
  return panelSection(filters, field)?.operator;
}

/**
 * The filters with `value` added to a field, or removed when it is there already (a checkmark in the panel). `operator`
 * is what a new condition is: the one it has keeps its own.
 *
 * "No label" stands alone: checking it unchecks the labels, and checking a label unchecks it. A condition can't be "has
 * label A or has no label" and still mean the same under "match any" and "match all", so the panel doesn't make one.
 */
export function toggleFilterValue(
  filters: IssueFilters,
  field: FilterField,
  value: string,
  operator: SectionOperator = 'is',
): IssueFilters {
  const current = filterValues(filters, field);
  const kind = filterOperator(filters, field) ?? operator;
  let next: readonly string[];
  if (isSingleChoice(field)) {
    next = current.includes(value) ? [] : [value];
  } else if (hasExclusiveNone(field) && value === noneValue(field)) {
    next = current.includes(value) ? [] : [value];
  } else {
    const others = hasExclusiveNone(field) ? current.filter((v) => v !== noneValue(field)) : current;
    next = others.includes(value) ? others.filter((v) => v !== value) : [...others, value];
  }
  return setFilterValues(filters, field, next, kind);
}

/** The stored condition of a section: `undefined` for no values (the field filters nothing). */
function sectionCondition(
  field: FilterField,
  operator: SectionOperator,
  values: readonly string[],
): IssueFilterCondition | undefined {
  if (values.length === 0) return undefined;
  if (hasExclusiveNone(field) && values.includes(noneValue(field))) {
    return makeCondition(field, operator === 'is' ? 'is_empty' : 'is_not_empty', []);
  }
  return makeCondition(field, operator === 'is' ? 'is_any_of' : 'is_none_of', values);
}

/**
 * The filters with the condition of one field's section replaced (added when the field had none, removed when `next`
 * is empty), as "is" (`operator`, "is any of") or "is not" ("is none of"). Values are put in canonical order and
 * repeats dropped; the field's other conditions stay as they are.
 */
export function setFilterValues(
  filters: IssueFilters,
  field: FilterField,
  next: readonly string[],
  operator: SectionOperator = 'is',
): IssueFilters {
  const index = panelConditionIndex(filters, field);
  const conditions = [...filters.conditions];
  const condition = sectionCondition(field, operator, next);
  if (!condition) {
    if (index >= 0) conditions.splice(index, 1);
  } else if (index >= 0) {
    conditions[index] = condition;
  } else {
    conditions.push(condition);
  }
  return filterOf(filters.match, conditions, filters.groups);
}

/** The custom range of a date field's section, if it has one. */
export function filterRange(filters: IssueFilters, field: FilterField): IssueFilterDateRange | undefined {
  const value = filterValues(filters, field).find(isRange);
  return value === undefined ? undefined : (parseIssueFilterDateRange(value) ?? undefined);
}

/**
 * The filters with the custom range of a date field set, or taken out (`undefined`). The due date keeps its other values
 * beside it; created and updated take one window or one range.
 */
export function setFilterRange(
  filters: IssueFilters,
  field: DateFilterField,
  range: IssueFilterDateRange | undefined,
  operator: SectionOperator = 'is',
): IssueFilters {
  const kind = filterOperator(filters, field) ?? operator;
  const current = filterValues(filters, field);
  const kept = isSingleChoice(field)
    ? range
      ? []
      : current.filter((value) => !isRange(value))
    : current.filter((value) => !isRange(value) && value !== noneValue(field));
  return setFilterValues(filters, field, range ? [...kept, issueFilterDateRangeValue(range)] : kept, kind);
}

/** The filters with their groups replaced, as the groups dialog leaves them. */
export function setFilterGroups(filters: IssueFilters, groups: readonly IssueFilterGroup[]): IssueFilters {
  return filterOf(filters.match, filters.conditions, groups);
}

/** The filters with a field's section turned to "is" or "is not", keeping its values. Nothing to turn without values. */
export function setFilterOperator(filters: IssueFilters, field: FilterField, operator: SectionOperator): IssueFilters {
  const values = filterValues(filters, field);
  if (values.length === 0 || filterOperator(filters, field) === operator) return filters;
  return setFilterValues(filters, field, values, operator);
}

/** The filters with "Match all" or "Match any" chosen. */
export function setFilterMatch(filters: IssueFilters, match: 'all' | 'any'): IssueFilters {
  return filters.match === match ? filters : filterOf(match, filters.conditions, filters.groups);
}

/** The filters with every condition of one field removed: the × on its chip. Groups keep theirs. */
export function clearFilterField(filters: IssueFilters, field: FilterField): IssueFilters {
  if (!filters.conditions.some((condition) => condition.field === field)) return filters;
  return filterOf(
    filters.match,
    filters.conditions.filter((condition) => condition.field !== field),
    filters.groups,
  );
}
