import { and, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { issue, visibleProject, visibleTeam } from '../database/schema.js';

// The permission rule as reusable SQL (data-model.md, "The permission rule"). Every read path filters with these, or
// with `PermissionService`, which is built on them. No other module joins the membership tables or the views itself:
// `access-sql.spec.ts` fails when one does.
//
// Each helper takes the person and the thing to test, each either a value (a UUID string) or a column / expression,
// and returns a predicate for a `where`, so it works in any query, with `Db` or inside a `Transaction`.

/** A UUID string, or a column or expression that gives one. */
export type UuidOperand = string | SQLWrapper;

/** The ids of the projects `userId` can see: a subquery for `in (…)`. */
export function visibleProjectIdsOf(userId: UuidOperand): SQL {
  return sql`select ${visibleProject.projectId} from ${visibleProject} where ${visibleProject.userId} = ${userId}`;
}

/** The ids of the teams `userId` can see: a subquery for `in (…)`. */
export function visibleTeamIdsOf(userId: UuidOperand): SQL {
  return sql`select ${visibleTeam.teamId} from ${visibleTeam} where ${visibleTeam.userId} = ${userId}`;
}

/** `userId` can see the project `projectId`. Archived projects stay visible. */
export function projectVisibleTo(userId: UuidOperand, projectId: UuidOperand): SQL {
  return sql`${projectId} in (${visibleProjectIdsOf(userId)})`;
}

/** `userId` can see the team `teamId`: a current owner of its workspace or a member of the team. */
export function teamVisibleTo(userId: UuidOperand, teamId: UuidOperand): SQL {
  return sql`${teamId} in (${visibleTeamIdsOf(userId)})`;
}

/** Aliased, so a `userId` or `issueId` column of an outer `issue` (such as `issue.assigneeId`) stays the outer one. */
const TARGET = 'visible_issue';
const target = alias(issue, TARGET);

/**
 * `userId` can see the issue `issueId`, through its **current** project. For every row under an issue (alias,
 * label, comment, Activity, marker), pass its `issue_id` column.
 */
export function issueVisibleTo(userId: UuidOperand, issueId: UuidOperand): SQL {
  return sql`${issueId} in (select ${target.id} from ${issue} as ${sql.identifier(TARGET)} where ${projectVisibleTo(userId, target.projectId)})`;
}

/** The scope columns of a change row (data-model.md, "Sync scopes"). Leave out a column the table doesn't have. */
export interface ScopeColumns {
  readonly projectId?: SQLWrapper;
  readonly refProjectId?: SQLWrapper;
  readonly teamId?: SQLWrapper;
  readonly userId?: SQLWrapper;
}

/**
 * The pull's filter: a row passes only when **every** scope column is null or passes for `userId`. The workspace
 * condition (`workspace_id = $w`, and the person a current member of it) is the caller's.
 */
export function scopeVisibleTo(userId: UuidOperand, columns: ScopeColumns): SQL {
  const conditions: SQL[] = [];
  const nullOr = (column: SQLWrapper, condition: SQL) => conditions.push(sql`(${column} is null or ${condition})`);
  if (columns.projectId) nullOr(columns.projectId, projectVisibleTo(userId, columns.projectId));
  if (columns.refProjectId) nullOr(columns.refProjectId, projectVisibleTo(userId, columns.refProjectId));
  if (columns.teamId) nullOr(columns.teamId, teamVisibleTo(userId, columns.teamId));
  if (columns.userId) nullOr(columns.userId, sql`${columns.userId} = ${userId}`);
  return and(...conditions) ?? sql`true`;
}
