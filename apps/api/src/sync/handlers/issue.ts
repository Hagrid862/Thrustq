import { eq } from 'drizzle-orm';
import { activityEvent, issue } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';
import { assertProjectNotArchived } from './checks.js';

/**
 * `issue.set_title`, last write wins. The reference handler: lock, check in the order of the spec, skip a no-op,
 * write the row and its Activity, then record the changes (the change writer locks the counter last).
 */
export const issueSetTitle: MutationHandler<'issue.set_title'> = async ({ issue_id, title }, context) => {
  const { tx, actor, permissions } = context;
  // Lock first, then check: a concurrent move or edit has committed by the time the checks read the row.
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issue_id)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issue_id);
  await assertProjectNotArchived(tx, current.projectId);
  if (current.title === title) return {};

  await tx.update(issue).set({ title }).where(eq(issue.id, issue_id));
  const [event] = await tx
    .insert(activityEvent)
    .values({
      issueId: issue_id,
      actorId: actor.userId,
      kind: 'title_changed',
      data: { from: current.title, to: title },
    })
    .returning({ id: activityEvent.id });
  if (!event) throw new Error('The activity event was not written');
  await changes.upsert(tx, 'issue', issue_id);
  await changes.upsert(tx, 'activity_event', event.id);
  return {};
};
