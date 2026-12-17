import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { activityEvent, type Comment, comment, issue } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { notifyMentions, recordMentions } from './mention.js';
import { createNotifications, recordNotifications } from './notify.js';

// Comments (#119; data-model.md "comment", sync-protocol.md "Order of checks"): append-only, only the author edits or
// deletes, and a delete wins over a later edit. Deleting removes the row, so a deleted comment is known only by its
// `comment_deleted` Activity entry, which has no foreign key to the comment.
//
// Lock order, as in the label handlers: the issue row first (so a concurrent `issue.move` has committed before the
// checks read the issue's project, and two changes to one issue's comments run one after the other), then the
// comment's own rows, and the change writer's counter last.

/** Locks the issue row. The issue's own row isn't written: comments only hold it still. */
async function lockIssue(tx: Transaction, issueId: string): Promise<void> {
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
}

/** The comment's `comment_deleted` entry, which is all that is left of a deleted comment. */
async function findDeletion(tx: Transaction, commentId: string) {
  const [entry] = await tx
    .select({ issueId: activityEvent.issueId, actorId: activityEvent.actorId })
    .from(activityEvent)
    .where(and(eq(activityEvent.commentId, commentId), eq(activityEvent.kind, 'comment_deleted')));
  return entry ?? null;
}

type Located =
  /** The comment exists, its issue is visible and not archived, and the issue row is locked. */
  | { readonly kind: 'live'; readonly row: Comment; readonly projectId: string }
  /** The comment was deleted: its issue is visible, and `actorId` is the person who deleted it, the author. */
  | { readonly kind: 'deleted'; readonly actorId: string };

/**
 * Steps 3 to 5 for `comment.edit` and `comment.delete`: the comment visible (`not_found` for one that doesn't exist,
 * is in a project the person can't see, or in another workspace), the person its author (`forbidden`), the project not
 * archived. A comment with no row is looked up as a deleted one (sync-protocol.md, "Deleted comments"): when its
 * entry is on a visible issue the answer is `deleted`, else `not_found`.
 */
async function locate(context: MutationContext, commentId: string, whatTheAuthorMay: string): Promise<Located> {
  const { tx, actor, permissions } = context;
  const [first] = await tx.select({ issueId: comment.issueId }).from(comment).where(eq(comment.id, commentId));
  if (first) {
    await lockIssue(tx, first.issueId);
    // Read again under the lock: a delete that was ahead of this one has committed, and the row is gone.
    const [row] = await tx.select().from(comment).where(eq(comment.id, commentId));
    if (row) {
      const current = await permissions.assertCanSeeIssue(tx, actor, row.issueId);
      if (row.authorId !== actor.userId) throw new MutationRejection('forbidden', whatTheAuthorMay);
      await assertProjectNotArchived(tx, current.projectId);
      return { kind: 'live', row, projectId: current.projectId };
    }
  }
  const deletion = await findDeletion(tx, commentId);
  if (!deletion || !(await permissions.canSeeIssue(tx, actor, deletion.issueId))) throw new NotFoundException();
  return { kind: 'deleted', actorId: deletion.actorId };
}

/**
 * `comment.create` (offline). The issue must be visible (`not_found`: also the answer when the issue's own creation
 * was rejected, there is no row) and its project not archived. The author is the person, never an argument. An `id`
 * that a comment has, or had (a deleted comment's id is still in its Activity), is `id_conflict`: a deleted comment
 * can't come back. Writes `comment_created` with the comment's id, a `commented` notification for each subscriber (P7)
 * and a `mentioned` one, with a subscription, for each person the body mentions (P9; `mention.ts`).
 */
export const commentCreate: MutationHandler<'comment.create'> = async ({ id, issue_id: issueId, body }, context) => {
  const { tx, actor, permissions } = context;
  await lockIssue(tx, issueId);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);

  const [taken] = await tx.select({ id: comment.id }).from(comment).where(eq(comment.id, id));
  if (taken || (await findDeletion(tx, id))) throw new MutationRejection('id_conflict', 'This id is already in use');
  // The checks above make a conflict rare, but a create with the same id on another issue may commit between the
  // check and this insert.
  const created = await tx
    .insert(comment)
    .values({ id, issueId, authorId: actor.userId, body })
    .onConflictDoNothing()
    .returning({ id: comment.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');

  const eventId = await writeActivity(context, issueId, 'comment_created', {}, { commentId: id });
  const notified = await createNotifications(context, {
    issueId,
    projectId: current.projectId,
    type: 'commented',
    commentId: id,
  });
  const mentioned = await notifyMentions(context, {
    issueId,
    projectId: current.projectId,
    before: '',
    after: body,
    commentId: id,
  });
  await changes.upsert(tx, 'comment', id);
  await changes.upsert(tx, 'activity_event', eventId);
  await recordNotifications(tx, notified);
  await recordMentions(tx, mentioned);
  return {};
};

/**
 * `comment.edit` (offline). Author only (`forbidden`). A deleted comment is `comment_deleted`: delete wins over a later
 * edit, whoever sends it, and nothing is written. The same text is a [no-op](sync-protocol.md#no-ops): no `edited_at`,
 * no Activity. Otherwise the body and `edited_at` are written, with `comment_edited`. A person the new body mentions and
 * the old one did not is told and subscribed (P9; `mention.ts`); an edit tells nobody else.
 */
export const commentEdit: MutationHandler<'comment.edit'> = async ({ comment_id: commentId, body }, context) => {
  const { tx } = context;
  const located = await locate(context, commentId, 'Only the author can edit a comment');
  if (located.kind === 'deleted') throw new MutationRejection('comment_deleted', 'The comment was deleted');
  const { row } = located;
  if (row.body === body) return {};

  await tx.update(comment).set({ body, editedAt: new Date() }).where(eq(comment.id, commentId));
  const eventId = await writeActivity(context, row.issueId, 'comment_edited', {}, { commentId });
  const mentioned = await notifyMentions(context, {
    issueId: row.issueId,
    projectId: located.projectId,
    before: row.body,
    after: body,
    commentId,
  });
  await changes.upsert(tx, 'comment', commentId);
  await changes.upsert(tx, 'activity_event', eventId);
  await recordMentions(tx, mentioned);
  return {};
};

/**
 * `comment.delete` (offline). Author only (`forbidden`). Deletes the row and writes `comment_deleted`, which keeps the
 * comment's id (no foreign key). A comment that is already deleted is a no-op when the person deleted it (two devices),
 * else `forbidden`: it writes nothing.
 */
export const commentDelete: MutationHandler<'comment.delete'> = async ({ comment_id: commentId }, context) => {
  const { tx, actor } = context;
  const located = await locate(context, commentId, 'Only the author can delete a comment');
  if (located.kind === 'deleted') {
    if (located.actorId !== actor.userId)
      throw new MutationRejection('forbidden', 'Only the author can delete a comment');
    return {};
  }

  const removed = await tx.delete(comment).where(eq(comment.id, commentId)).returning();
  const eventId = await writeActivity(context, located.row.issueId, 'comment_deleted', {}, { commentId });
  await changes.delete(tx, 'comment', removed);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};
