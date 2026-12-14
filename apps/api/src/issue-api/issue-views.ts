import type { IssueSummary, PersonRef } from '@thrustq/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { type Client, isAnyUuid } from '../database/database.js';
import { issue, issueLabel, label, project } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';

// The shapes the issue endpoints answer with, built from rows the caller may already see. Nothing here decides
// visibility: the callers select the issue ids through `projectVisibleTo` (the sync pull's filter), and everything
// reached from an issue (its labels, parent, people) is in the same workspace and, for the parent, the same project.

export const keyOf = (prefix: string, number: number): string => `${prefix}-${number}`;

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

/** The summaries of `ids`, in that order. An id that is not an issue of the workspace is left out. */
export async function summaries(client: Client, workspaceId: string, ids: readonly string[]): Promise<IssueSummary[]> {
  if (ids.length === 0) return [];
  const rows = await client
    .select({
      id: issue.id,
      number: issue.number,
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
      assigneeId: issue.assigneeId,
      parentId: issue.parentId,
      dueDate: issue.dueDate,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      projectId: project.id,
      projectName: project.name,
      prefix: project.prefix,
      teamId: project.teamId,
      archivedAt: project.archivedAt,
    })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(isAnyUuid(issue.id, ids), eq(project.workspaceId, workspaceId)));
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
      due_date: row.dueDate,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    });
  }
  return ids.flatMap((id) => {
    const found = byId.get(id);
    return found ? [found] : [];
  });
}
