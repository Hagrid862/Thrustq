import { and, eq } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import { issue, issueLabel, label } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { type LabelRow, lockLabel } from './label.js';

/**
 * Locks the issue row and the label, then the checks in the order of the spec: the issue visible and the label in the
 * workspace (step 3, `not_found`), the project not archived (step 5).
 */
async function lockIssueAndLabel(context: MutationContext, issueId: string, labelId: string): Promise<LabelRow> {
  const { tx, actor, permissions } = context;
  // Lock first, then check: a concurrent move has committed by the time the checks read the row, so the label is
  // never written under a project the person can't see. Label changes of one issue also run one after the other.
  // Two adds of different labels would keep both without the lock (they write different rows); it is for the move.
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  const found = await lockLabel(context, labelId, 'share');
  if (!found) throw new MutationRejection('not_found', 'Not found');
  await assertProjectNotArchived(tx, current.projectId);
  return found;
}

/**
 * `issue.add_label` (offline), an operation that merges: it adds one `issue_label` row and never replaces the set
 * (ADR 0002), so two people adding different labels to one issue keep both: they write different rows. A label the issue has is a no-op that
 * writes nothing. Writes `label_added` with the label.
 *
 * A group is never on an issue (`validation_failed`). An issue has one label of a group: another one of it comes off, with
 * its own `label_removed`.
 *
 * Lock order: the issue row, then the change writer's counter. The issue itself isn't written, so it isn't in the log.
 */
export const issueAddLabel: MutationHandler<'issue.add_label'> = async ({ issue_id, label_id }, context) => {
  const { tx } = context;
  const wanted = await lockIssueAndLabel(context, issue_id, label_id);
  // Not `invalid_label`: a client from before groups offers one as a label, and would not know the code.
  if (wanted.isGroup) throw new MutationRejection('validation_failed', 'A group is not put on an issue');

  // The group's lock waits out a label that is being moved into it, so the read below sees it there.
  if (wanted.parentId) await lockLabel(context, wanted.parentId, 'share');
  const [has] = await tx
    .select({ id: issueLabel.id })
    .from(issueLabel)
    .where(and(eq(issueLabel.issueId, issue_id), eq(issueLabel.labelId, label_id)));
  if (has) return {};

  const events: string[] = [];
  const replaced = wanted.parentId
    ? await tx
        .select({ id: issueLabel.id, labelId: issueLabel.labelId })
        .from(issueLabel)
        .innerJoin(label, eq(label.id, issueLabel.labelId))
        .where(and(eq(issueLabel.issueId, issue_id), eq(label.parentId, wanted.parentId)))
    : [];
  const taken =
    replaced.length === 0
      ? []
      : await tx
          .delete(issueLabel)
          .where(
            isAnyUuid(
              issueLabel.id,
              replaced.map((other) => other.id),
            ),
          )
          .returning();
  for (const other of replaced) {
    events.push(await writeActivity(context, issue_id, 'label_removed', { label_id: other.labelId }));
  }

  const added = await tx
    .insert(issueLabel)
    .values({ issueId: issue_id, labelId: label_id })
    .onConflictDoNothing()
    .returning({ id: issueLabel.id });
  const [row] = added;
  if (!row) return {};

  events.push(await writeActivity(context, issue_id, 'label_added', { label_id }));
  // The change writer last: it takes the workspace counter.
  if (taken.length > 0) await changes.delete(tx, 'issue_label', taken);
  await changes.upsert(tx, 'issue_label', row.id);
  await changes.upsert(tx, 'activity_event', events);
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
