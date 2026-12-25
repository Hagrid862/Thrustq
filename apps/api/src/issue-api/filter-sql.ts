import {
  ISSUE_FILTER_RELATION_VALUES,
  type IssueFilterAgeValue,
  type IssueFilterClock,
  type IssueFilterCondition,
  type IssueFilterGroup,
  type IssueFilterRelationValue,
  issueFilterInstants,
  parseIssueFilterDateRange,
} from '@thrustq/shared';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isAnyUuid } from '../database/database.js';
import {
  comment,
  cycle,
  issue,
  issueLabel,
  issueRelation,
  issueSearch,
  issueSubscription,
  project,
} from '../database/schema.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';
import { ownTextWhere } from './fold-sql.js';

// The SQL of an issue filter v2 (#428, product rule P4). `compileIssueFilter` in `packages/shared/src/issue-filter.ts`
// is the definition of what a filter means: this file says the same thing to PostgreSQL, and the test in
// `issue-filter.spec.ts` runs both over the same issues and compares them. Change the two together.
//
// The dates (#433) come from the same `IssueFilterClock` the predicate reads, bound as parameters: this file never asks
// the database for `now()`, so a date or a time zone cannot be read one way here and another there.

/** What the conditions need besides the filter: the clock, and who is asking (a cycle of a team they can't see isn't one). */
export type FilterSqlContext = { clock: IssueFilterClock; userId: string };

/** Whether the filter narrows anything: a condition with no values (the schema refuses it) filters nothing. */
function isEffective(condition: IssueFilterCondition): boolean {
  return !('values' in condition) || condition.values.length > 0;
}

/**
 * "The column holds one of the values", never `null`: a missing value (the assignee of an unassigned issue) is a plain
 * `false`, so `not` of it is `true` and "is none of" keeps the unassigned issues, as the predicate does.
 */
function holdsOneOf(column: SQL, values: readonly (string | null)[], asUuid: boolean): SQL {
  const alternatives: SQL[] = [];
  if (values.includes(null)) alternatives.push(sql`${column} is null`);
  const listed = values.filter((value): value is string => value !== null);
  if (listed.length > 0) {
    alternatives.push(asUuid ? isAnyUuid(column, listed) : sql`${column} = any(${sql.param(listed)}::text[])`);
  }
  return sql`coalesce((${sql.join(alternatives, sql` or `)}), false)`;
}

function hasLabelIn(labelIds: readonly string[] | null): SQL {
  const inList = labelIds ? sql` and ${isAnyUuid(issueLabel.labelId, labelIds)}` : sql``;
  return sql`exists (select 1 from ${issueLabel} where ${issueLabel.issueId} = ${issue.id}${inList})`;
}

/** "The issue has one of these values", as a plain true or false (never null), for a due date. */
function dueHolds(values: readonly string[], clock: IssueFilterClock): SQL {
  const alternatives: SQL[] = [];
  if (values.includes('overdue')) alternatives.push(sql`${issue.dueDate} < ${clock.today}::date`);
  if (values.includes('due_this_week')) {
    alternatives.push(sql`${issue.dueDate} between ${clock.weekStart}::date and ${clock.weekEnd}::date`);
  }
  for (const value of values) {
    const range = parseIssueFilterDateRange(value);
    if (!range) continue;
    const ends: SQL[] = [sql`${issue.dueDate} is not null`];
    if (range.from !== null) ends.push(sql`${issue.dueDate} >= ${range.from}::date`);
    if (range.to !== null) ends.push(sql`${issue.dueDate} <= ${range.to}::date`);
    alternatives.push(sql`(${sql.join(ends, sql` and `)})`);
  }
  return sql`coalesce((${sql.join(alternatives, sql` or `)}), false)`;
}

/**
 * Created or updated within the widest of the windows (windows are nested, so the oldest cutoff is the one) or within
 * one of the date ranges, whose days are those of the clock's time zone.
 */
function ageHolds(column: SQL, values: readonly string[], clock: IssueFilterClock): SQL {
  const alternatives: SQL[] = [];
  const [oldest] = values.flatMap((value) => clock.since[value as IssueFilterAgeValue] ?? []).toSorted();
  if (oldest !== undefined) alternatives.push(sql`${column} >= ${oldest}::timestamptz`);
  for (const value of values) {
    const range = parseIssueFilterDateRange(value);
    if (!range) continue;
    const { since, before } = issueFilterInstants(range, clock.timeZone);
    const ends: SQL[] = [sql`true`];
    if (since !== null) ends.push(sql`${column} >= ${since}::timestamptz`);
    if (before !== null) ends.push(sql`${column} < ${before}::timestamptz`);
    alternatives.push(sql`(${sql.join(ends, sql` and `)})`);
  }
  return sql`(${sql.join(alternatives, sql` or `)})`;
}

/** Aliased, so that the columns of the listed `issue` outside a subquery stay the listed one's. */
const OTHER = 'filter_other_issue';
const otherIssue = alias(issue, OTHER);

const isOpen = (status: SQL) => sql`${status} not in ('done', 'canceled', 'duplicate')`;

/**
 * An issue on the other end of a relation, or a sub-issue: only one the caller sees counts, like in their own copy, and
 * none in the trash. (A
 * sub-issue is always in its parent's project today; the check keeps the rule if that ever changes.)
 */
function otherWhere(userId: string, condition: SQL): SQL {
  return sql`exists (select 1 from ${issue} as ${sql.identifier(OTHER)} where ${condition} and ${otherIssue.deletedAt} is null and ${projectVisibleTo(userId, otherIssue.projectId)})`;
}

function relationHolds(value: IssueFilterRelationValue, userId: string): SQL {
  const related = (mine: SQL, theirs: SQL, type: string, also: SQL = sql`true`) =>
    sql`exists (select 1 from ${issueRelation} where ${mine} = ${issue.id} and ${issueRelation.type} = ${type} and ${otherWhere(userId, sql`${otherIssue.id} = ${theirs} and ${also}`)})`;
  const from = sql`${issueRelation.issueId}`;
  const to = sql`${issueRelation.relatedIssueId}`;
  const open = isOpen(sql`${otherIssue.status}`);
  switch (value) {
    case 'blocked':
      return related(to, from, 'blocks', open);
    case 'blocking':
      return sql`(${isOpen(sql`${issue.status}`)} and ${related(from, to, 'blocks', open)})`;
    case 'related':
      // One row for both directions, the smaller ID first.
      return sql`(${related(from, to, 'related')} or ${related(to, from, 'related')})`;
    case 'duplicate':
      return related(from, to, 'duplicate_of');
    case 'has_sub_issues':
      return otherWhere(userId, sql`${otherIssue.parentId} = ${issue.id}`);
  }
}

function anyRelation(values: readonly IssueFilterRelationValue[], userId: string): SQL {
  return sql`(${sql.join(
    values.map((value) => relationHolds(value, userId)),
    sql` or `,
  )})`;
}

/**
 * The issue is in a cycle of its project's team that the caller sees, and the cycle is one of the IDs, or today (UTC) is
 * in it (`current`), or it has not started (`upcoming`): the rule of the `cycle` parameter of the list, alternatives
 * joined by "or". A cycle the caller can't see is read as one that does not exist.
 */
function cycleHolds(values: readonly string[], userId: string, clock: IssueFilterClock): SQL {
  const alternatives: SQL[] = [];
  if (values.includes('current')) {
    alternatives.push(
      sql`(${cycle.startsOn} <= ${clock.utcToday}::date and ${cycle.endsOn} >= ${clock.utcToday}::date)`,
    );
  }
  if (values.includes('upcoming')) alternatives.push(sql`${cycle.startsOn} > ${clock.utcToday}::date`);
  const ids = values.filter((value) => value !== 'current' && value !== 'upcoming');
  if (ids.length > 0) alternatives.push(isAnyUuid(cycle.id, ids));
  return sql`exists (select 1 from ${cycle} where ${cycle.id} = ${issue.cycleId} and ${cycle.teamId} = ${project.teamId} and ${teamVisibleTo(userId, cycle.teamId)} and (${sql.join(alternatives, sql` or `)}))`;
}

/** The column of each field that is one value of the issue. */
const COLUMNS = {
  status: { column: sql`${issue.status}`, asUuid: false },
  priority: { column: sql`${issue.priority}`, asUuid: false },
  assignee: { column: sql`${issue.assigneeId}`, asUuid: true },
  creator: { column: sql`${issue.creatorId}`, asUuid: true },
  project: { column: sql`${issue.projectId}`, asUuid: true },
  // The team of the issue's project, which every query that uses the filter joins.
  team: { column: sql`${project.teamId}`, asUuid: true },
  milestone: { column: sql`${issue.milestoneId}`, asUuid: true },
  parent: { column: sql`${issue.parentId}`, asUuid: true },
  team_status: { column: sql`${issue.statusId}`, asUuid: true },
} as const;

/** "The estimate is one of these", as a plain true or false. */
function estimateHolds(values: readonly string[]): SQL {
  return sql`coalesce(${issue.estimate} = any(${sql.param(values.map(Number))}::int[]), false)`;
}

/**
 * The caller is subscribed, by the rule of `lib/notification/subscription.ts` in the web app and `notify.ts`: their own
 * manual choice decides, and without one they created the issue, have it assigned or wrote a comment on it.
 */
function subscribed(userId: string): SQL {
  const own = sql`from ${issueSubscription} where ${issueSubscription.issueId} = ${issue.id} and ${issueSubscription.userId} = ${userId}`;
  return sql`coalesce(
    (select ${issueSubscription.subscribed} ${own}),
    ${issue.creatorId} = ${userId}::uuid
      or coalesce(${issue.assigneeId} = ${userId}::uuid, false)
      or exists (select 1 from ${comment} where ${comment.issueId} = ${issue.id} and ${comment.authorId} = ${userId})
  )`;
}

/**
 * The title or the searched part of the description has one of the texts. Both are read folded from `issue_search`
 * (migration 0031), so that no description is folded again for each value of each condition.
 */
function contentHolds(values: readonly string[]): SQL {
  const alternatives = values.map((value) => {
    // Folding leaves `\`, `%` and `_` as they are, so they are escaped first.
    const escaped = value.replace(/[\\%_]/g, (character) => `\\${character}`);
    const pattern = sql`'%' || "public"."thrustq_fold"(${escaped}) || '%'`;
    return sql`${issueSearch.title} like ${pattern} or ${issueSearch.description} like ${pattern}`;
  });
  // With several texts the description is decompressed once for all of them.
  return ownTextWhere([sql`(${sql.join(alternatives, sql` or `)})`], values.length > 1);
}

/** A field with a test of its own and a way to say "none": the four operators built from the two. */
function operatorSql(condition: IssueFilterCondition, holds: (values: readonly string[]) => SQL, isEmpty: SQL): SQL {
  switch (condition.op) {
    case 'is_any_of':
      return holds(condition.values as string[]);
    case 'is_none_of':
      return sql`not ${holds(condition.values as string[])}`;
    case 'is_empty':
      return isEmpty;
    case 'is_not_empty':
      return sql`not ${isEmpty}`;
  }
}

/**
 * "The SLA is in one of these states", as a plain true or false (never null): the rule of `slaStateOf` in
 * `packages/shared/src/sla.ts`, at the clock's instant. The columns are read to the millisecond, as a client has them.
 */
function slaHolds(values: readonly string[], clock: IssueFilterClock): SQL {
  const ms = (column: SQLWrapper) => sql`date_trunc('milliseconds', ${column})`;
  const now = sql`${clock.now}::timestamptz`;
  const deadline = ms(issue.slaBreachesAt);
  // At risk once less than a quarter of the time is left, and never longer than a day before the deadline.
  const riskFrom = sql`${deadline} - least(interval '24 hours', (${deadline} - ${ms(issue.slaStartedAt)}) / 4)`;
  const running = sql`${issue.slaCompletedAt} is null`;
  const states: Record<string, SQL> = {
    on_track: sql`(${running} and ${deadline} > ${now} and ${now} < ${riskFrom})`,
    at_risk: sql`(${running} and ${deadline} > ${now} and ${now} >= ${riskFrom})`,
    breached: sql`(${running} and ${deadline} <= ${now})`,
    met: sql`(${ms(issue.slaCompletedAt)} <= ${deadline})`,
    missed: sql`(${ms(issue.slaCompletedAt)} > ${deadline})`,
  };
  const alternatives = values.flatMap((value) => states[value] ?? []);
  return sql`coalesce(${issue.slaStartedAt} is not null and (${sql.join(alternatives, sql` or `)}), false)`;
}

function conditionSql(condition: IssueFilterCondition, { clock, userId }: FilterSqlContext): SQL {
  if (condition.field === 'due_date' || condition.field === 'created' || condition.field === 'updated') {
    return datedSql(condition, clock);
  }
  if (condition.field === 'completed') {
    return operatorSql(
      condition,
      (values) => sql`coalesce(${ageHolds(sql`${issue.completedAt}`, values, clock)}, false)`,
      sql`(${issue.completedAt} is null)`,
    );
  }
  if (condition.field === 'sla') {
    return operatorSql(
      condition,
      (values) => slaHolds(values, clock),
      sql`(${issue.slaStartedAt} is null or ${issue.slaBreachesAt} is null)`,
    );
  }
  if (condition.field === 'estimate') {
    return operatorSql(condition, estimateHolds, sql`(${issue.estimate} is null)`);
  }
  if (condition.field === 'subscriber') {
    return operatorSql(condition, () => subscribed(userId), sql`false`);
  }
  if (condition.field === 'content') {
    return operatorSql(condition, contentHolds, sql`(${issue.description} ~ E'^[ \\t\\n\\r]*$')`);
  }
  if (condition.field === 'cycle') {
    switch (condition.op) {
      case 'is_any_of':
        return cycleHolds(condition.values, userId, clock);
      case 'is_none_of':
        return sql`not ${cycleHolds(condition.values, userId, clock)}`;
      case 'is_empty':
        return sql`${issue.cycleId} is null`;
      case 'is_not_empty':
        return sql`${issue.cycleId} is not null`;
    }
  }
  if (condition.field === 'relation') {
    switch (condition.op) {
      case 'is_any_of':
        return anyRelation(condition.values, userId);
      case 'is_none_of':
        return sql`not ${anyRelation(condition.values, userId)}`;
      case 'is_empty':
        return sql`not ${anyRelation(ISSUE_FILTER_RELATION_VALUES, userId)}`;
      case 'is_not_empty':
        return anyRelation(ISSUE_FILTER_RELATION_VALUES, userId);
    }
  }
  if (condition.field === 'label') {
    switch (condition.op) {
      case 'is_any_of':
        return hasLabelIn(condition.values);
      case 'is_none_of':
        return sql`not ${hasLabelIn(condition.values)}`;
      case 'is_empty':
        return sql`not ${hasLabelIn(null)}`;
      case 'is_not_empty':
        return hasLabelIn(null);
    }
  }
  const { column, asUuid } = COLUMNS[condition.field];
  switch (condition.op) {
    case 'is_any_of':
      return holdsOneOf(column, condition.values, asUuid);
    case 'is_none_of':
      return sql`not ${holdsOneOf(column, condition.values, asUuid)}`;
    case 'is_empty':
      return sql`${column} is null`;
    case 'is_not_empty':
      return sql`${column} is not null`;
  }
}

/** A due date, a creation time or an update time: a window of values, or none at all. */
function datedSql(
  condition: IssueFilterCondition & { field: 'due_date' | 'created' | 'updated' },
  clock: IssueFilterClock,
): SQL {
  const column = condition.field === 'created' ? sql`${issue.createdAt}` : sql`${issue.updatedAt}`;
  const holds = (values: readonly string[]) =>
    condition.field === 'due_date' ? dueHolds(values, clock) : ageHolds(column, values, clock);
  switch (condition.op) {
    case 'is_any_of':
      return holds(condition.values);
    case 'is_none_of':
      return sql`not ${holds(condition.values)}`;
    // A creation and an update time are always set.
    case 'is_empty':
      return condition.field === 'due_date' ? sql`${issue.dueDate} is null` : sql`false`;
    case 'is_not_empty':
      return condition.field === 'due_date' ? sql`${issue.dueDate} is not null` : sql`true`;
  }
}

/** One level of a filter, or `undefined` when nothing in it narrows the issues. */
function groupSql(group: IssueFilterGroup, context: FilterSqlContext): SQL | undefined {
  const parts = group.conditions.filter(isEffective).map((condition) => conditionSql(condition, context));
  for (const child of group.groups ?? []) {
    const part = groupSql(child, context);
    if (part) parts.push(part);
  }
  if (parts.length === 0) return undefined;
  return sql`(${sql.join(parts, group.match === 'any' ? sql` or ` : sql` and `)})`;
}

/**
 * The `where` of a filter over `issue` joined to its `project`, or `undefined` when it keeps every issue (no effective
 * condition, under `all` and `any` alike). Visibility of the listed issues is not here: the caller adds
 * `projectVisibleTo` as for every other filter of the list. Every id is a bound parameter, as an array, so the statement
 * does not grow with the number of ids.
 */
export function issueFilterWhere(filter: IssueFilterGroup, context: FilterSqlContext): SQL | undefined {
  return groupSql(filter, context);
}
