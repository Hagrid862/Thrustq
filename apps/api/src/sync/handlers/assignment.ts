import { and, asc, eq, isNull } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import { assignmentMarker, issue, project } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';

// "Mark as seen" (#196; F16, D24; data-model.md "assignment_marker"). The marker itself is written by the mutations
// that assign (`issue.create`, `issue.set_assignee`) and deleted by those that unassign or take access away; these two
// only set `assignment_seen_at` on the person's own unseen markers. A marker is not issue data: no Activity, and the
// issue's `updated_at` doesn't change.
//
// A marker is in its owner's user scope, so each change reaches that person only. Neither mutation checks the
// archived state of the project: seeing an assignment is not an edit, and an issue in a project archived after it was
// assigned must still lose its dot.

/**
 * `assignment.mark_seen`, offline. The issue must be visible (step 3: `not_found` for one that doesn't exist, is in a
 * project the person can't see or in another workspace). It marks the person's own marker on it as seen; no marker,
 * one that is seen already, or the marker of another person (the issue's assignee is someone else) is a no-op that
 * writes nothing: "own marker only", so nobody learns who an issue is assigned to or whether they have seen it.
 *
 * Lock order: the issue row, as `issue.set_assignee` takes it (`for update`). A reassignment that is ahead of this
 * mutation has committed and deleted the marker by the time it reads, so it finds none; one that follows waits for
 * this transaction and then deletes the row it updated, with a `delete` change after the `upsert`.
 */
export const assignmentMarkSeen: MutationHandler<'assignment.mark_seen'> = async ({ issue_id }, context) => {
  const { tx, actor, permissions } = context;
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issue_id)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, issue_id);

  const [marked] = await tx
    .update(assignmentMarker)
    .set({ assignmentSeenAt: new Date() })
    .where(
      and(
        eq(assignmentMarker.issueId, issue_id),
        eq(assignmentMarker.userId, actor.userId),
        isNull(assignmentMarker.assignmentSeenAt),
      ),
    )
    .returning({ id: assignmentMarker.id });
  if (marked) await changes.upsert(tx, 'assignment_marker', marked.id);
  return {};
};

/**
 * `assignment.mark_all_seen`, offline: every unseen marker of the person in the workspace, one `upsert` each. None
 * left is a no-op (F16, step 3: the ⌘K command and the button of My issues are #197's).
 *
 * It names no row, so there is nothing to check but the membership the push has already checked. The markers are
 * locked in id order before they are updated: a transaction that takes several of them (this one, a person losing
 * access to several issues) can then wait for another but, from this side, never hold one while waiting for a lower
 * one. A marker that a reassignment deleted meanwhile is simply not selected.
 */
export const assignmentMarkAllSeen: MutationHandler<'assignment.mark_all_seen'> = async (_args, context) => {
  const { tx, actor } = context;
  const unseen = await tx
    .select({ id: assignmentMarker.id })
    .from(assignmentMarker)
    .innerJoin(issue, eq(issue.id, assignmentMarker.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(assignmentMarker.userId, actor.userId),
        isNull(assignmentMarker.assignmentSeenAt),
        eq(project.workspaceId, actor.workspaceId),
      ),
    )
    .orderBy(asc(assignmentMarker.id))
    .for('update', { of: assignmentMarker });
  if (unseen.length === 0) return {};

  const ids = unseen.map((row) => row.id);
  await tx.update(assignmentMarker).set({ assignmentSeenAt: new Date() }).where(isAnyUuid(assignmentMarker.id, ids));
  await changes.upsert(tx, 'assignment_marker', ids);
  return {};
};
