import { and, count, isNotNull, isNull, not, type SQL, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import {
  type AssignmentMarker,
  activityEvent,
  assignmentMarker,
  issue,
  project,
  writeTime,
} from '../../database/schema.js';
import { projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';

/** What `unassignLostAccess` changed, for the caller's change writer calls. */
export interface LostAccess {
  /** The issues it unassigned. */
  readonly issueIds: readonly string[];
  /** Their deleted assignment markers. */
  readonly markers: readonly AssignmentMarker[];
  /** The `assignee_changed` entries it wrote. */
  readonly eventIds: readonly string[];
}

/** The issues matching `where` whose assignee can't see their project: the ones D9 unassigns. */
function lostAccessWhere(where: SQL): SQL | undefined {
  return and(where, isNotNull(issue.assigneeId), not(projectVisibleTo(issue.assigneeId, issue.projectId)));
}

/**
 * How many issues `unassignLostAccess` would unassign now, for the same `where`. For a dry run: make the change that
 * reduces access in a transaction that is rolled back, then count.
 */
export async function countLostAccess(tx: Transaction, where: SQL): Promise<number> {
  // What a person is told: issues in the trash are unassigned too, but aren't issues to them any more.
  const [row] = await tx
    .select({ n: count() })
    .from(issue)
    .where(and(lostAccessWhere(where), isNull(issue.deletedAt)));
  return row?.n ?? 0;
}

/**
 * D9, "Losing access unassigns" (data-model.md, "Rules that span tables"): after a change that can reduce access, in
 * the same transaction, every issue matching `where` whose assignee can no longer see its project is unassigned, its
 * marker deleted, and an `assignee_changed` entry with `reason: lost_access` written by the person whose change caused
 * it. Comments and Activity stay. It takes the same number of statements for any number of issues, and returns the
 * issues, markers and entries in issue id order.
 *
 * Writes no change: the caller writes them after all its locks (the change writer locks the counter last), with
 * `writeLostAccessChanges` or, for a move, as part of the move's changes.
 */
export async function unassignLostAccess(tx: Transaction, actorId: string, where: SQL): Promise<LostAccess> {
  const lost = await tx
    .select({ id: issue.id, assigneeId: issue.assigneeId })
    .from(issue)
    .where(lostAccessWhere(where))
    .orderBy(issue.id)
    .for('update');
  if (lost.length === 0) return { issueIds: [], markers: [], eventIds: [] };
  const issueIds = lost.map((row) => row.id);
  await tx.update(issue).set({ assigneeId: null }).where(isAnyUuid(issue.id, issueIds));
  const deleted = await tx.delete(assignmentMarker).where(isAnyUuid(assignmentMarker.issueId, issueIds)).returning();
  // The arrays are one parameter each, whatever the number of issues. The entries' ids ascend with the issues'.
  const written = await tx.execute<{ id: string; issue_id: string }>(sql`
    insert into ${activityEvent} (issue_id, actor_id, kind, data, created_at)
    select l.issue_id, ${actorId}::uuid, 'assignee_changed',
      jsonb_build_object('from', l.assignee_id, 'to', null, 'reason', 'lost_access'), ${writeTime}
    from unnest(${sql.param(issueIds)}::uuid[], ${sql.param(lost.map((row) => row.assigneeId))}::uuid[])
      with ordinality as l(issue_id, assignee_id, position)
    order by l.position
    returning id, issue_id`);

  // Neither statement promises an order, and the change writer numbers the rows in the order it gets them.
  const markerOf = new Map(deleted.map((marker) => [marker.issueId, marker]));
  const eventOf = new Map(written.rows.map((event) => [event.issue_id, event.id]));
  const markers = issueIds.flatMap((id) => markerOf.get(id) ?? []);
  const eventIds = issueIds.map((id) => {
    const eventId = eventOf.get(id);
    if (!eventId) throw new Error('The activity event was not written');
    return eventId;
  });
  return { issueIds, markers, eventIds };
}

/** The changes of an unassignment: the issues, their deleted markers and the new Activity. */
export async function writeLostAccessChanges(tx: Transaction, lost: LostAccess): Promise<void> {
  if (lost.issueIds.length === 0) return;
  await changes.upsert(tx, 'issue', lost.issueIds);
  if (lost.markers.length > 0) await changes.delete(tx, 'assignment_marker', lost.markers);
  await changes.upsert(tx, 'activity_event', lost.eventIds);
}

/**
 * As D9 for assignees: a project matching `where` whose lead can no longer see it has no lead any more. Returns their
 * ids. Call it before `unassignLostAccess`: project rows are locked before issue rows (README, "One lock order").
 *
 * Writes no change: the caller does, with `changes.upsert(tx, 'project', …)`.
 */
export async function clearLostLeads(tx: Transaction, where: SQL): Promise<string[]> {
  const rows = await tx
    .update(project)
    .set({ leadId: null })
    .where(and(where, isNotNull(project.leadId), not(projectVisibleTo(project.leadId, project.id))))
    .returning({ id: project.id });
  return rows.map((row) => row.id);
}
