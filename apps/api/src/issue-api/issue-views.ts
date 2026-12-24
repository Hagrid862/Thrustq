import {
  type CycleRef,
  ISSUE_API_REACTION_USERS_MAX,
  type IssueSummary,
  type PersonRef,
  type ReactionSummary,
  utcDate,
} from '@thrustq/shared';
import { and, asc, eq, inArray, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { type Client, isAnyUuid } from '../database/database.js';
import { cycle, issue, issueLabel, label, project, reaction, teamStatus } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';

// The shapes the issue endpoints answer with, built from rows the caller may already see. Nothing here decides
// visibility: the callers select the issue ids through `projectVisibleTo` (the sync pull's filter), and everything
// reached from an issue (its labels, parent, people) is in the same workspace and, for the parent, the same project.

export const keyOf = (prefix: string, number: number): string => `${prefix}-${number}`;

/** A cycle row as the API shows it. `today` is a UTC date (`YYYY-MM-DD`): the cycle is current while it is in it. */
export function cycleRef(
  row: { id: string; number: number; name: string | null; startsOn: string; endsOn: string },
  today: string,
): CycleRef {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    starts_on: row.startsOn,
    ends_on: row.endsOn,
    current: row.startsOn <= today && today <= row.endsOn,
  };
}

const permissions = new PermissionService();

/**
 * The people of `ids` as an issue shows them: an id and a name. The name only for a current member of the workspace: a
 * person who has left keeps the id on their old comments and Activity, and nothing else (no name, never an address).
 */
export async function personRefs(
  client: Client,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, PersonRef>> {
  const names = await permissions.currentMemberNames(client, workspaceId, ids);
  return new Map([...new Set(ids)].map((id) => [id, { id, name: names.get(id) ?? null }]));
}

/**
 * The reactions `condition` selects, per comment id (`null` is the issue's description): each emoji with how many put it
 * there and who, in the order it first appeared. `condition` must keep to targets the caller can see.
 */
export async function reactionSummaries(
  client: Client,
  workspaceId: string,
  condition: SQL | undefined,
): Promise<Map<string | null, ReactionSummary[]>> {
  const rows = await client
    .select({ commentId: reaction.commentId, userId: reaction.userId, emoji: reaction.emoji })
    .from(reaction)
    .where(condition)
    .orderBy(asc(reaction.createdAt), asc(reaction.id));
  const targets = new Map<string | null, Map<string, string[]>>();
  for (const row of rows) {
    const emojis = targets.get(row.commentId) ?? new Map<string, string[]>();
    targets.set(row.commentId, emojis);
    const users = emojis.get(row.emoji);
    if (users) users.push(row.userId);
    else emojis.set(row.emoji, [row.userId]);
  }
  const people = await personRefs(
    client,
    workspaceId,
    rows.map((row) => row.userId),
  );
  return new Map(
    [...targets].map(([commentId, emojis]) => [
      commentId,
      [...emojis].map(([emoji, users]) => ({
        emoji,
        count: users.length,
        users: users.slice(0, ISSUE_API_REACTION_USERS_MAX).map((id) => people.get(id) ?? { id, name: null }),
      })),
    ]),
  );
}

/** The summaries of `ids`, in that order. An id that is not an issue of the workspace is left out. */
export async function summaries(
  client: Client,
  workspaceId: string,
  ids: readonly string[],
  // Only the trash asks for issues that are in it.
  { deleted = false }: { deleted?: boolean } = {},
): Promise<IssueSummary[]> {
  if (ids.length === 0) return [];
  const rows = await client
    .select({
      id: issue.id,
      number: issue.number,
      title: issue.title,
      status: issue.status,
      statusId: issue.statusId,
      statusName: teamStatus.name,
      priority: issue.priority,
      assigneeId: issue.assigneeId,
      parentId: issue.parentId,
      dueDate: issue.dueDate,
      estimate: issue.estimate,
      milestoneId: issue.milestoneId,
      snoozedUntil: issue.snoozedUntil,
      slaStartedAt: issue.slaStartedAt,
      slaBreachesAt: issue.slaBreachesAt,
      slaCompletedAt: issue.slaCompletedAt,
      completedAt: issue.completedAt,
      issueArchivedAt: issue.archivedAt,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      projectId: project.id,
      projectName: project.name,
      prefix: project.prefix,
      teamId: project.teamId,
      archivedAt: project.archivedAt,
      cycleId: cycle.id,
      cycleNumber: cycle.number,
      cycleName: cycle.name,
      cycleStartsOn: cycle.startsOn,
      cycleEndsOn: cycle.endsOn,
    })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    // Always one of the team that owns the project (`issue_status_assign`), and the join says so again.
    .leftJoin(teamStatus, and(eq(teamStatus.id, issue.statusId), eq(teamStatus.teamId, project.teamId)))
    // The cycle of the issue, shown with it and with no check of its own: whoever sees an issue sees the team that owns
    // its project (only a team's members and the owners see its projects), and P2 keeps the cycle in that team, which
    // the join says again so that a cycle left over from another team is never shown.
    .leftJoin(cycle, and(eq(cycle.id, issue.cycleId), eq(cycle.teamId, project.teamId)))
    .where(
      and(
        isAnyUuid(issue.id, ids),
        eq(project.workspaceId, workspaceId),
        deleted ? isNotNull(issue.deletedAt) : isNull(issue.deletedAt),
      ),
    );
  const labelRows = await client
    .select({ issueId: issueLabel.issueId, id: label.id, name: label.name, color: label.color })
    .from(issueLabel)
    .innerJoin(label, eq(label.id, issueLabel.labelId))
    .where(isAnyUuid(issueLabel.issueId, ids))
    .orderBy(label.name, label.id);
  const labelsByIssue = new Map<string, { id: string; name: string; color: (typeof labelRows)[number]['color'] }[]>();
  for (const row of labelRows) {
    const list = labelsByIssue.get(row.issueId) ?? [];
    list.push({ id: row.id, name: row.name, color: row.color });
    labelsByIssue.set(row.issueId, list);
  }
  const parentIds = rows.flatMap((row) => (row.parentId ? [row.parentId] : []));
  const parents = new Map<string, number>();
  if (parentIds.length > 0) {
    for (const row of await client
      .select({ id: issue.id, number: issue.number })
      .from(issue)
      .where(inArray(issue.id, [...new Set(parentIds)]))) {
      parents.set(row.id, row.number);
    }
  }
  const people = await personRefs(
    client,
    workspaceId,
    rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])),
  );

  const today = utcDate(new Date());
  const byId = new Map<string, IssueSummary>();
  for (const row of rows) {
    const parentNumber = row.parentId ? parents.get(row.parentId) : undefined;
    byId.set(row.id, {
      id: row.id,
      key: keyOf(row.prefix, row.number),
      number: row.number,
      workspace_id: workspaceId,
      title: row.title,
      status: row.status,
      status_id: row.statusId,
      status_name: row.statusName,
      priority: row.priority,
      assignee: row.assigneeId ? (people.get(row.assigneeId) ?? null) : null,
      labels: labelsByIssue.get(row.id) ?? [],
      project: {
        id: row.projectId,
        name: row.projectName,
        prefix: row.prefix,
        team_id: row.teamId,
        archived: row.archivedAt !== null,
      },
      // A parent is always in the same project (`issue_parent_fk`), so it has the same prefix.
      parent:
        row.parentId && parentNumber !== undefined ? { id: row.parentId, key: keyOf(row.prefix, parentNumber) } : null,
      cycle:
        row.cycleId !== null && row.cycleNumber !== null && row.cycleStartsOn !== null && row.cycleEndsOn !== null
          ? cycleRef(
              {
                id: row.cycleId,
                number: row.cycleNumber,
                name: row.cycleName,
                startsOn: row.cycleStartsOn,
                endsOn: row.cycleEndsOn,
              },
              today,
            )
          : null,
      due_date: row.dueDate,
      estimate: row.estimate,
      // A milestone is one of the issue's project (`issue_milestone_fk`), which the caller sees.
      milestone_id: row.milestoneId,
      snoozed_until: row.snoozedUntil?.toISOString() ?? null,
      sla_started_at: row.slaStartedAt?.toISOString() ?? null,
      sla_breaches_at: row.slaBreachesAt?.toISOString() ?? null,
      sla_completed_at: row.slaCompletedAt?.toISOString() ?? null,
      completed_at: row.completedAt?.toISOString() ?? null,
      archived_at: row.issueArchivedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    });
  }
  return ids.flatMap((id) => {
    const found = byId.get(id);
    return found ? [found] : [];
  });
}
