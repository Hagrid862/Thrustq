import { and, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isAnyUuid } from '../database/database.js';
import { document, issue, team, teamMember, visibleProject, visibleTeam, workspaceMember } from '../database/schema.js';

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

/** `userId` can see the team `teamId`: an owner of its workspace, a member of the team, or any non-guest if it is public. */
export function teamVisibleTo(userId: UuidOperand, teamId: UuidOperand): SQL {
  return sql`${teamId} in (${visibleTeamIdsOf(userId)})`;
}

/** Whether the person is also a member of a workspace other than this one (#716). */
export function inAnotherWorkspace(userId: UuidOperand, workspaceId: UuidOperand): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${workspaceMember}
    where ${workspaceMember.userId} = ${userId} and ${workspaceMember.removedAt} is null
      and ${workspaceMember.workspaceId} <> ${workspaceId})`;
}

/**
 * `userId` is a current member of the workspace who is not a guest: who sees its initiatives and workspace documents.
 */
export function fullMemberOf(userId: UuidOperand, workspaceId: UuidOperand): SQL {
  return sql`exists (select 1 from ${workspaceMember} as ${sql.identifier('full_member')}
    where full_member.user_id = ${userId} and full_member.workspace_id = ${workspaceId}
      and full_member.removed_at is null and full_member.role <> 'guest')`;
}

/**
 * `userId` can see the subject of a `page_notification` (#810): an initiative, or a document that is not in the trash,
 * by its current place.
 */
export function pageVisibleTo(
  userId: UuidOperand,
  workspaceId: UuidOperand,
  subject: { initiativeId: UuidOperand; documentId: UuidOperand },
): SQL {
  return sql`case when ${subject.documentId}::uuid is null then ${fullMemberOf(userId, workspaceId)}
    else exists (select 1 from ${document} as ${sql.identifier('seen_document')}
      where seen_document.id = ${subject.documentId}::uuid and seen_document.deleted_at is null
        and case
          when seen_document.project_id is not null then ${projectVisibleTo(userId, sql`seen_document.project_id`)}
          when seen_document.team_id is not null then ${teamVisibleTo(userId, sql`seen_document.team_id`)}
          else ${fullMemberOf(userId, workspaceId)}
        end)
    end`;
}

/** Aliased, so the columns of an outer query over the same tables stay the outer ones. */
const theirs = alias(workspaceMember, 'guest_person');
const mine = alias(teamMember, 'guest_team_member');
const myTeam = alias(team, 'guest_team');
/** The view's columns by name: an aliased view's columns don't get the casing of the schema. */
const theirSight = { userId: sql.raw('guest_sight.user_id'), teamId: sql.raw('guest_sight.team_id') };

/**
 * The people a **guest** may know of in the workspace (docs/architecture/permissions.md, "Guests and people"): themself,
 * and everyone who can see a team they are a member of. A subquery of user ids for `in (…)`. Only for a guest: every
 * other role knows everyone in the workspace, former members too.
 */
export function peopleVisibleToGuest(guestId: UuidOperand, workspaceId: UuidOperand): SQL {
  return sql`select ${theirs.userId} from ${workspaceMember} as ${sql.identifier('guest_person')}
    where ${theirs.workspaceId} = ${workspaceId} and (${theirs.userId} = ${guestId} or ${theirs.userId} in (
      select ${theirSight.userId} from ${teamMember} as ${sql.identifier('guest_team_member')}
      join ${team} as ${sql.identifier('guest_team')} on ${myTeam.id} = ${mine.teamId}
      join ${visibleTeam} as ${sql.identifier('guest_sight')} on ${theirSight.teamId} = ${mine.teamId}
      where ${mine.userId} = ${guestId} and ${myTeam.workspaceId} = ${workspaceId}))`;
}

/**
 * The part of the pull filter only a guest has, on top of the scope columns: of the workspace-wide rows, the `user` and
 * `workspace_member` rows of the people they may know of, no workspace issue or document template, no workspace
 * document or comment, notification or subscription on one, and no initiative, its projects, updates, notifications or
 * subscriptions. `entity` and `id` name the row; `teamId` and `projectId` are its scope columns.
 */
export function workspaceRowVisibleToGuest(
  guestId: string,
  workspaceId: string,
  row: { entity: SQLWrapper; id: SQLWrapper; teamId: SQLWrapper; projectId: SQLWrapper },
): SQL {
  const people = peopleVisibleToGuest(guestId, workspaceId);
  return sql`case ${row.entity}
    when 'user' then ${row.id} in (${people})
    when 'workspace_member' then ${row.id} in (
      select ${workspaceMember.id} from ${workspaceMember}
      where ${workspaceMember.workspaceId} = ${workspaceId} and ${workspaceMember.userId} in (${people}))
    when 'issue_template' then ${row.teamId} is not null or ${row.projectId} is not null
    when 'document' then ${row.teamId} is not null or ${row.projectId} is not null
    when 'document_comment' then ${row.teamId} is not null or ${row.projectId} is not null
    when 'initiative' then false
    when 'initiative_project' then false
    when 'initiative_update' then false
    when 'page_notification' then ${row.teamId} is not null or ${row.projectId} is not null
    when 'page_subscription' then ${row.teamId} is not null or ${row.projectId} is not null
    when 'document_template' then ${row.teamId} is not null
    else true
  end`;
}

/**
 * Whether a change row can alter which people a guest knows of: any change to a workspace membership, or one to a team
 * or its members among `teamIds`. Such a change makes the guest's next pull a `reset`.
 */
export function changeRebuildsGuest(row: { entity: SQLWrapper; teamId: SQLWrapper }, teamIds: readonly string[]): SQL {
  const inTeams = teamIds.length === 0 ? sql`false` : isAnyUuid(row.teamId, teamIds);
  return sql`(${row.entity} = 'workspace_member' or (${row.entity} in ('team', 'team_member') and ${inTeams}))`;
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
