import type { IssueFilter, IssueFilterCondition } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import { isAnyUuid } from '../database/database.js';
import { issue, issueLabel } from '../database/schema.js';

// The SQL of an issue filter v2 (#428, product rule P4). `compileIssueFilter` in `packages/shared/src/issue-filter.ts`
// is the definition of what a filter means: this file says the same thing to PostgreSQL, and the test in
// `issue-filter.spec.ts` runs both over the same issues and compares them. Change the two together.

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

function conditionSql(condition: IssueFilterCondition): SQL {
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
          : sql`${issue.projectId}`;
  const asUuid = condition.field === 'assignee' || condition.field === 'project';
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

/**
 * The `where` of a filter over `issue`, or `undefined` when it keeps every issue (no effective condition, under `all`
 * and `any` alike). Visibility is not here: the caller adds `projectVisibleTo` as for every other filter of the list.
 * Every id is a bound parameter, as an array, so the statement does not grow with the filter.
 */
export function issueFilterWhere(filter: IssueFilter): SQL | undefined {
  const parts = filter.conditions.filter(isEffective).map(conditionSql);
  if (parts.length === 0) return undefined;
  return sql`(${sql.join(parts, filter.match === 'any' ? sql` or ` : sql` and `)})`;
}
