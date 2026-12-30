import { and, eq, isNull } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { notification, reaction } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived } from './checks.js';
import { commentOfIssue, findDeletion, lockIssue } from './comment.js';
import { createNotifications, recordNotifications } from './notify.js';

// Emoji reactions (#695; data-model.md "reaction") on a comment, or on the issue's description: one row per person,
// target and emoji. They are no Activity and no change of the issue. The issue row is locked first, as for comments.

/** The person's own reaction with one emoji on one target. */
const own = (userId: string, issueId: string, commentId: string | null, emoji: string) =>
  and(
    eq(reaction.issueId, issueId),
    commentId === null ? isNull(reaction.commentId) : eq(reaction.commentId, commentId),
    eq(reaction.userId, userId),
    eq(reaction.emoji, emoji),
  );

/**
 * Whether the person was already told, and hasn't read it, that the actor reacted here: then another reaction, or the
 * same one taken back and added again, tells them nothing more.
 */
async function alreadyTold(
  tx: Transaction,
  by: { userId: string; actorId: string },
  issueId: string,
  commentId: string | null,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: notification.id })
    .from(notification)
    .where(
      and(
        eq(notification.issueId, issueId),
        eq(notification.userId, by.userId),
        eq(notification.actorId, by.actorId),
        eq(notification.type, 'reacted'),
        commentId === null ? isNull(notification.commentId) : eq(notification.commentId, commentId),
        isNull(notification.readAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Tells the comment's author, or for the description the issue's creator, unless they are the one who reacted. */
async function tell(
  context: MutationContext,
  spec: { userId: string; issueId: string; projectId: string; commentId: string | null; emoji: string },
): Promise<string[]> {
  const { tx, actor } = context;
  const { userId, issueId, projectId, commentId, emoji } = spec;
  if (userId === actor.userId || (await alreadyTold(tx, { userId, actorId: actor.userId }, issueId, commentId))) {
    return [];
  }
  return createNotifications(context, {
    issueId,
    projectId,
    type: 'reacted',
    ...(commentId !== null && { commentId }),
    data: { emoji },
    to: { userId },
  });
}

/**
 * `reaction.add` (offline). The issue visible and not archived; a comment must be of that issue (`not_found`, or
 * `comment_deleted`). A reaction the person has there already is a no-op. Notifies `reacted`.
 */
export const reactionAdd: MutationHandler<'reaction.add'> = async (
  { id, issue_id: issueId, comment_id: commentId = null, emoji },
  context,
) => {
  const { tx, actor, permissions } = context;
  await lockIssue(tx, issueId);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  const target = commentId === null ? null : await commentOfIssue(tx, issueId, commentId);

  const [has] = await tx
    .select({ id: reaction.id })
    .from(reaction)
    .where(own(actor.userId, issueId, commentId, emoji));
  if (has) return {};
  // Nothing else of this person's on this target can be inserted meanwhile (the issue is locked), so a conflict is the id.
  const created = await tx
    .insert(reaction)
    .values({ id, issueId, commentId, userId: actor.userId, emoji })
    .onConflictDoNothing()
    .returning({ id: reaction.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');

  const notified = await tell(context, {
    userId: target ? target.authorId : current.creatorId,
    issueId,
    projectId: current.projectId,
    commentId,
    emoji,
  });
  await changes.upsert(tx, 'reaction', id);
  await recordNotifications(tx, notified);
  return {};
};

/**
 * `reaction.remove` (offline). Takes the person's own reaction away. One that isn't there is a no-op, also when its
 * comment was deleted meanwhile, which removed it.
 */
export const reactionRemove: MutationHandler<'reaction.remove'> = async (
  { issue_id: issueId, comment_id: commentId = null, emoji },
  context,
) => {
  const { tx, actor, permissions } = context;
  await lockIssue(tx, issueId);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  if (commentId !== null) {
    if ((await findDeletion(tx, commentId))?.issueId === issueId) return {};
    await commentOfIssue(tx, issueId, commentId);
  }

  const removed = await tx
    .delete(reaction)
    .where(own(actor.userId, issueId, commentId, emoji))
    .returning();
  if (removed.length > 0) await changes.delete(tx, 'reaction', removed);
  return {};
};
