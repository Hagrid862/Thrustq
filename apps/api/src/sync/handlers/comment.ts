import { NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { activityEvent, type Comment, comment, issue, reaction } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { notifyMentions, recordMentions } from './mention.js';
import { createNotifications, recordNotifications } from './notify.js';
import { recordReferences, relateReferences } from './references.js';

// Comments (#119; data-model.md "comment", sync-protocol.md "Order of checks"): append-only, only the author edits or
// deletes, and a delete wins over a later edit. Deleting removes the row, so a deleted comment is known only by its
// `comment_deleted` Activity entry, which has no foreign key to the comment.
//
// Threads (#695) are one level deep: a reply names the first comment of its thread. Deleting that comment leaves the
// replies, and anyone who sees the issue resolves and reopens a thread.
//
// Lock order, as in the label handlers: the issue row first (so a concurrent `issue.move` has committed before the
// checks read the issue's project, and two changes to one issue's comments run one after the other), then the
// comment's own rows, and the change writer's counter last.

/** Locks the issue row. The issue's own row isn't written: comments and reactions only hold it still. */
export async function lockIssue(tx: Transaction, issueId: string): Promise<void> {
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
}

/** The comment's `comment_deleted` entry, which is all that is left of a deleted comment. */
export async function findDeletion(tx: Transaction, commentId: string) {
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
 * A comment that a mutation names on an issue the person was already checked against: it must be of that issue
 * (`not_found`, or `comment_deleted` when it was deleted from it).
 */
export async function commentOfIssue(tx: Transaction, issueId: string, commentId: string): Promise<Comment> {
  const [row] = await tx.select().from(comment).where(eq(comment.id, commentId));
  if (row?.issueId === issueId) return row;
  if (!row && (await findDeletion(tx, commentId))?.issueId === issueId) {
    throw new MutationRejection('comment_deleted', 'The comment was deleted');
  }
  throw new NotFoundException();
}

async function projectOfIssue(tx: Transaction, issueId: string): Promise<{ projectId: string }> {
  const [row] = await tx.select({ projectId: issue.projectId }).from(issue).where(eq(issue.id, issueId));
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Steps 3 to 5 for `comment.edit`, `comment.delete` and `comment.set_resolved`: the comment visible (`not_found` for one that doesn't exist,
 * is in a project the person can't see, or in another workspace), the person its author (`forbidden`; `null` lets
 * anyone who sees it), the project not archived. A comment with no row is looked up as a deleted one (sync-protocol.md, "Deleted comments"): when its
 * entry is on a visible issue the answer is `deleted`, else `not_found`.
 */
async function locate(
  context: MutationContext,
  commentId: string,
  whatOnlyTheAuthorMay: string | null,
): Promise<Located> {
  const { tx, actor, permissions } = context;
  const [first] = await tx.select({ issueId: comment.issueId }).from(comment).where(eq(comment.id, commentId));
  if (first) {
    await lockIssue(tx, first.issueId);
    // Read again under the lock: a delete that was ahead of this one has committed, and the row is gone.
    const [row] = await tx.select().from(comment).where(eq(comment.id, commentId));
    if (row) {
      // The integration's copy is changed as what it copies was, whether or not the owner it acts as can see it.
      const current = context.external?.copy
        ? await projectOfIssue(tx, row.issueId)
        : await permissions.assertCanSeeIssue(tx, actor, row.issueId);
      if (whatOnlyTheAuthorMay !== null && row.authorId !== actor.userId && !context.external?.copy) {
        throw new MutationRejection('forbidden', whatOnlyTheAuthorMay);
      }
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
 * can't come back. With `parent_id` it is a reply: the parent is a first comment of this issue (`not_found`, or
 * `comment_deleted`; a reply as the parent is `invalid_parent`). Writes `comment_created` with the comment's id, a
 * `commented` notification for each subscriber (P7), with the thread's `parent_id` for a reply, and a `mentioned` one,
 * with a subscription, for each person the body mentions (P9; `mention.ts`).
 */
export const commentCreate: MutationHandler<'comment.create'> = async (
  { id, issue_id: issueId, body, parent_id: parentId = null, references },
  context,
) => {
  const { tx, actor, permissions } = context;
  await lockIssue(tx, issueId);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  if (parentId !== null && (await commentOfIssue(tx, issueId, parentId)).parentId !== null) {
    throw new MutationRejection('invalid_parent', 'A reply can’t be replied to');
  }

  const [taken] = await tx.select({ id: comment.id }).from(comment).where(eq(comment.id, id));
  if (taken || (await findDeletion(tx, id))) throw new MutationRejection('id_conflict', 'This id is already in use');
  // The checks above make a conflict rare, but a create with the same id on another issue may commit between the
  // check and this insert.
  const created = await tx
    .insert(comment)
    .values({ id, issueId, authorId: actor.userId, body, parentId, externalAuthor: context.external?.author ?? null })
    .onConflictDoNothing()
    .returning({ id: comment.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');

  const eventId = await writeActivity(context, issueId, 'comment_created', {}, { commentId: id });
  const notified = await createNotifications(context, {
    issueId,
    projectId: current.projectId,
    type: 'commented',
    commentId: id,
    ...(parentId !== null && { data: { parent_id: parentId } }),
  });
  const referenced = await relateReferences(context, issueId, '', references === false ? '' : body);
  const mentioned = await notifyMentions(context, {
    issueId,
    projectId: current.projectId,
    before: '',
    after: body,
    commentId: id,
  });
  // A new comment brings a snoozed issue back to its triage queue.
  if (current.snoozedUntil !== null) {
    await tx
      .update(issue)
      .set({ snoozedUntil: null, updatedAt: sql`${issue.updatedAt}` })
      .where(eq(issue.id, issueId));
    await changes.upsert(tx, 'issue', issueId);
  }
  await changes.upsert(tx, 'comment', id);
  await changes.upsert(tx, 'activity_event', eventId);
  await recordNotifications(tx, notified);
  await recordMentions(tx, mentioned);
  await recordReferences(tx, referenced);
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
  const referenced = await relateReferences(context, row.issueId, row.body, body);
  await changes.upsert(tx, 'comment', commentId);
  await changes.upsert(tx, 'activity_event', eventId);
  await recordMentions(tx, mentioned);
  await recordReferences(tx, referenced);
  return {};
};

/**
 * `comment.delete` (offline). Author only (`forbidden`). Deletes the row, with its reactions, and writes
 * `comment_deleted`, which keeps the comment's id (no foreign key). Replies to it stay. A comment that is already deleted is a no-op when the person deleted it (two devices),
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

  const reactions = await tx.delete(reaction).where(eq(reaction.commentId, commentId)).returning();
  const removed = await tx.delete(comment).where(eq(comment.id, commentId)).returning();
  const eventId = await writeActivity(context, located.row.issueId, 'comment_deleted', {}, { commentId });
  if (reactions.length > 0) await changes.delete(tx, 'reaction', reactions);
  await changes.delete(tx, 'comment', removed);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};

/**
 * `comment.set_resolved` (offline, #695). Any member who sees the issue resolves or reopens a thread, on its first
 * comment (`invalid_parent` on a reply); a deleted one is `comment_deleted`. The same state is a no-op. Writes
 * `comment_resolved` or `comment_unresolved`, which the webhooks report as `comment.updated`. Nobody is notified.
 */
export const commentSetResolved: MutationHandler<'comment.set_resolved'> = async (
  { comment_id: commentId, resolved },
  context,
) => {
  const { tx, actor } = context;
  const located = await locate(context, commentId, null);
  if (located.kind === 'deleted') throw new MutationRejection('comment_deleted', 'The comment was deleted');
  const { row } = located;
  if (row.parentId !== null) {
    throw new MutationRejection('invalid_parent', 'Only the first comment of a thread can be resolved');
  }
  if ((row.resolvedAt !== null) === resolved) return {};

  await tx
    .update(comment)
    .set({ resolvedAt: resolved ? new Date() : null, resolvedBy: resolved ? actor.userId : null })
    .where(eq(comment.id, commentId));
  const kind = resolved ? 'comment_resolved' : 'comment_unresolved';
  const eventId = await writeActivity(context, row.issueId, kind, {}, { commentId });
  await changes.upsert(tx, 'comment', commentId);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};
