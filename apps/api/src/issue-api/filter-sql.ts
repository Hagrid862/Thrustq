import type { IssueFilter, IssueFilterAgeValue, IssueFilterClock, IssueFilterCondition } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import { isAnyUuid } from '../database/database.js';
import { cycle, issue, issueLabel, project } from '../database/schema.js';
import { teamVisibleTo } from '../permission/visibility.js';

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
  return sql`coalesce((${sql.join(alternatives, sql` or `)}), false)`;
}

/** Created or updated within the widest of the windows: windows are nested, so the oldest cutoff is the one. */
function ageHolds(column: SQL, values: readonly string[], clock: IssueFilterClock): SQL {
  const oldest = values.map((value) => clock.since[value as IssueFilterAgeValue]).reduce((a, b) => (a < b ? a : b));
  return sql`${column} >= ${oldest}::timestamptz`;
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

function conditionSql(condition: IssueFilterCondition, { clock, userId }: FilterSqlContext): SQL {
  if (condition.field === 'due_date' || condition.field === 'created' || condition.field === 'updated') {
    return datedSql(condition, clock);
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
  const column =
    condition.field === 'status'
      ? sql`${issue.status}`
      : condition.field === 'priority'
        ? sql`${issue.priority}`
        : condition.field === 'assignee'
          ? sql`${issue.assigneeId}`
          : condition.field === 'creator'
            ? sql`${issue.creatorId}`
            : sql`${issue.projectId}`;
  const asUuid = condition.field === 'assignee' || condition.field === 'project' || condition.field === 'creator';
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

/**
 * The `where` of a filter over `issue`, or `undefined` when it keeps every issue (no effective condition, under `all`
 * and `any` alike). Visibility is not here: the caller adds `projectVisibleTo` as for every other filter of the list.
 * Every id is a bound parameter, as an array, so the statement does not grow with the filter.
 */
export function issueFilterWhere(filter: IssueFilter, context: FilterSqlContext): SQL | undefined {
  const parts = filter.conditions.filter(isEffective).map((condition) => conditionSql(condition, context));
  if (parts.length === 0) return undefined;
  return sql`(${sql.join(parts, filter.match === 'any' ? sql` or ` : sql` and `)})`;
}
