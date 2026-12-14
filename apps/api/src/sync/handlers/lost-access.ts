import { and, count, eq, isNotNull, not, type SQL } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { type AssignmentMarker, activityEvent, assignmentMarker, issue } from '../../database/schema.js';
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
  const [row] = await tx.select({ n: count() }).from(issue).where(lostAccessWhere(where));
  return row?.n ?? 0;
}

/**
 * D9, "Losing access unassigns" (data-model.md, "Rules that span tables"): after a change that can reduce access, in
 * the same transaction, every issue matching `where` whose assignee can no longer see its project is unassigned, its
 * marker deleted, and an `assignee_changed` entry with `reason: lost_access` written by the person whose change caused
 * it. Comments and Activity stay.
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
  const markers: AssignmentMarker[] = [];
  const eventIds: string[] = [];
  for (const { id, assigneeId } of lost) {
    await tx.update(issue).set({ assigneeId: null }).where(eq(issue.id, id));
    markers.push(...(await tx.delete(assignmentMarker).where(eq(assignmentMarker.issueId, id)).returning()));
    const [event] = await tx
      .insert(activityEvent)
      .values({
        issueId: id,
        actorId,
        kind: 'assignee_changed',
        data: { from: assigneeId, to: null, reason: 'lost_access' },
      })
      .returning({ id: activityEvent.id });
    if (!event) throw new Error('The activity event was not written');
    eventIds.push(event.id);
  }
  return { issueIds: lost.map((row) => row.id), markers, eventIds };
}

/** The changes of an unassignment: the issues, their deleted markers and the new Activity. */
export async function writeLostAccessChanges(tx: Transaction, lost: LostAccess): Promise<void> {
  if (lost.issueIds.length === 0) return;
  await changes.upsert(tx, 'issue', lost.issueIds);
  if (lost.markers.length > 0) await changes.delete(tx, 'assignment_marker', lost.markers);
  await changes.upsert(tx, 'activity_event', lost.eventIds);
}
