import { and, eq } from 'drizzle-orm';
import { issue, issueLabel } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { assertLabelInWorkspace } from './label.js';

/**
 * Locks the issue row, then the checks in the order of the spec: the issue visible and the label in the workspace
 * (step 3, `not_found`), the project not archived (step 5).
 */
async function lockIssueAndLabel(context: MutationContext, issueId: string, labelId: string): Promise<void> {
  const { tx, actor, permissions } = context;
  // Lock first, then check: a concurrent move has committed by the time the checks read the row, so the label is
  // never written under a project the person can't see. Label changes of one issue also run one after the other.
  // Two adds of different labels would keep both without the lock (they write different rows); it is for the move.
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertLabelInWorkspace(context, labelId);
  await assertProjectNotArchived(tx, current.projectId);
}

/**
 * `issue.add_label` (offline), an operation that merges: it adds one `issue_label` row and never replaces the set
 * (ADR 0002), so two people adding different labels to one issue keep both: they write different rows. A label the issue has is a no-op that
 * writes nothing. Writes `label_added` with the label.
 *
 * Lock order: the issue row, then the change writer's counter. The issue itself isn't written, so it isn't in the log.
 */
export const issueAddLabel: MutationHandler<'issue.add_label'> = async ({ issue_id, label_id }, context) => {
  const { tx } = context;
  await lockIssueAndLabel(context, issue_id, label_id);

  const added = await tx
    .insert(issueLabel)
    .values({ issueId: issue_id, labelId: label_id })
    .onConflictDoNothing()
    .returning({ id: issueLabel.id });
  const [row] = added;
  if (!row) return {};

  const eventId = await writeActivity(context, issue_id, 'label_added', { label_id });
  await changes.upsert(tx, 'issue_label', row.id);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};

/** `issue.remove_label` (offline): deletes the `issue_label` row. A label the issue doesn't have is a no-op. Writes `label_removed`. */
export const issueRemoveLabel: MutationHandler<'issue.remove_label'> = async ({ issue_id, label_id }, context) => {
  const { tx } = context;
  await lockIssueAndLabel(context, issue_id, label_id);

  const removed = await tx
    .delete(issueLabel)
    .where(and(eq(issueLabel.issueId, issue_id), eq(issueLabel.labelId, label_id)))
    .returning();
  if (removed.length === 0) return {};

  const eventId = await writeActivity(context, issue_id, 'label_removed', { label_id });
  await changes.delete(tx, 'issue_label', removed);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};
