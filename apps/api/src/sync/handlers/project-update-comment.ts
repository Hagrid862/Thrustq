import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { projectUpdate, projectUpdateComment, projectUpdateReaction } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived, lockVisibleProject } from './checks.js';

// Comments and reactions on project updates (#775; online). Anyone who can see the project comments and reacts; a
// comment is edited by its author and deleted by its author, an owner or an admin. None of them is Activity or notifies anybody.
//
// The project row is locked first, as for the update itself, so they can't run beside the delete of the update, an
// archive or a change that takes access away.

/** The update a person may write on: in this workspace, its project visible and not archived. `not_found` otherwise. */
async function lockTarget(context: MutationContext, updateId: string) {
  const { tx, actor } = context;
  const ofThisWorkspace = and(eq(projectUpdate.id, updateId), eq(projectUpdate.workspaceId, actor.workspaceId));
  const [found] = await tx.select({ projectId: projectUpdate.projectId }).from(projectUpdate).where(ofThisWorkspace);
  if (!found) throw new NotFoundException();
  await lockVisibleProject(context, found.projectId);
  await assertProjectNotArchived(tx, found.projectId);
  // Read again: it may have been deleted while this waited for the project.
  const [current] = await tx.select().from(projectUpdate).where(ofThisWorkspace);
  if (!current) throw new NotFoundException();
  return current;
}

/**
 * A comment with its project locked and visible (step 3), then the role (the author, or an owner or admin where `ownerToo`),
 * then the project not archived.
 */
async function lockComment(context: MutationContext, commentId: string, { ownerToo }: { ownerToo: boolean }) {
  const { tx, actor, permissions } = context;
  const ofThisWorkspace = and(
    eq(projectUpdateComment.id, commentId),
    eq(projectUpdateComment.workspaceId, actor.workspaceId),
  );
  const [found] = await tx
    .select({ projectId: projectUpdateComment.projectId })
    .from(projectUpdateComment)
    .where(ofThisWorkspace);
  if (!found) throw new NotFoundException();
  await lockVisibleProject(context, found.projectId);
  // Read again: it may have been deleted while this waited for the project.
  const [current] = await tx.select().from(projectUpdateComment).where(ofThisWorkspace).for('update');
  if (!current) throw new NotFoundException();
  if (current.authorId !== actor.userId) {
    const admin = ownerToo && isWorkspaceAdmin((await permissions.assertMember(tx, actor)).role);
    if (!admin) throw new ForbiddenException();
  }
  await assertProjectNotArchived(tx, current.projectId);
  return current;
}

export const projectUpdateCommentCreate: MutationHandler<'project_update_comment.create'> = async (args, context) => {
  const { tx, actor } = context;
  const update = await lockTarget(context, args.project_update_id);
  const created = await tx
    .insert(projectUpdateComment)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      projectId: update.projectId,
      projectUpdateId: update.id,
      authorId: actor.userId,
      body: args.body,
    })
    .onConflictDoNothing({ target: projectUpdateComment.id })
    .returning({ id: projectUpdateComment.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'project_update_comment', args.id);
  return {};
};

export const projectUpdateCommentEdit: MutationHandler<'project_update_comment.edit'> = async (args, context) => {
  const { tx } = context;
  const current = await lockComment(context, args.comment_id, { ownerToo: false });
  if (current.body === args.body) return {};
  await tx
    .update(projectUpdateComment)
    .set({ body: args.body, editedAt: sql`now()` })
    .where(eq(projectUpdateComment.id, current.id));
  await changes.upsert(tx, 'project_update_comment', current.id);
  return {};
};

export const projectUpdateCommentDelete: MutationHandler<'project_update_comment.delete'> = async (
  { comment_id },
  context,
) => {
  const { tx } = context;
  const current = await lockComment(context, comment_id, { ownerToo: true });
  const reactions = await tx
    .delete(projectUpdateReaction)
    .where(eq(projectUpdateReaction.commentId, current.id))
    .returning();
  await tx.delete(projectUpdateComment).where(eq(projectUpdateComment.id, current.id));
  if (reactions.length > 0) await changes.delete(tx, 'project_update_reaction', reactions);
  await changes.delete(tx, 'project_update_comment', [current]);
  return {};
};

/** The person's own reaction with one emoji on one target. */
const own = (userId: string, updateId: string, commentId: string | null, emoji: string) =>
  and(
    eq(projectUpdateReaction.projectUpdateId, updateId),
    commentId === null ? isNull(projectUpdateReaction.commentId) : eq(projectUpdateReaction.commentId, commentId),
    eq(projectUpdateReaction.userId, userId),
    eq(projectUpdateReaction.emoji, emoji),
  );

/** `not_found` for a comment that is not one of the update's. */
async function assertCommentOf({ tx }: MutationContext, updateId: string, commentId: string): Promise<void> {
  const [found] = await tx
    .select({ id: projectUpdateComment.id })
    .from(projectUpdateComment)
    .where(and(eq(projectUpdateComment.id, commentId), eq(projectUpdateComment.projectUpdateId, updateId)));
  if (!found) throw new NotFoundException();
}

/** `project_update_reaction.add`. A reaction the person has there already is a no-op. */
export const projectUpdateReactionAdd: MutationHandler<'project_update_reaction.add'> = async (
  { id, project_update_id: updateId, comment_id: commentId = null, emoji },
  context,
) => {
  const { tx, actor } = context;
  const update = await lockTarget(context, updateId);
  if (commentId !== null) await assertCommentOf(context, updateId, commentId);
  const [has] = await tx
    .select({ id: projectUpdateReaction.id })
    .from(projectUpdateReaction)
    .where(own(actor.userId, updateId, commentId, emoji));
  if (has) return {};
  // Nothing else of this project can be inserted meanwhile (it is locked), so a conflict is the id.
  const created = await tx
    .insert(projectUpdateReaction)
    .values({
      id,
      workspaceId: actor.workspaceId,
      projectId: update.projectId,
      projectUpdateId: updateId,
      commentId,
      userId: actor.userId,
      emoji,
    })
    .onConflictDoNothing()
    .returning({ id: projectUpdateReaction.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'project_update_reaction', id);
  return {};
};

/** `project_update_reaction.remove`: the person's own. One that isn't there is a no-op. */
export const projectUpdateReactionRemove: MutationHandler<'project_update_reaction.remove'> = async (
  { project_update_id: updateId, comment_id: commentId = null, emoji },
  context,
) => {
  const { tx, actor } = context;
  await lockTarget(context, updateId);
  const removed = await tx
    .delete(projectUpdateReaction)
    .where(own(actor.userId, updateId, commentId, emoji))
    .returning();
  if (removed.length > 0) await changes.delete(tx, 'project_update_reaction', removed);
  return {};
};
