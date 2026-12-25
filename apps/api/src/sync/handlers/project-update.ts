import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { projectUpdate, projectUpdateComment, projectUpdateReaction } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived, lockVisibleProject } from './checks.js';

// `project_update.create`, `.edit` and `.delete` (online): anyone who can see the project posts an update; its author
// edits it; its author, an owner or an admin deletes it, with the comments and reactions on it.

/**
 * The update, with its project locked and visible (step 3), then the role (step 4: the author, or an owner where
 * `ownerToo`), then the project not archived (step 5).
 */
async function lockUpdate(context: MutationContext, updateId: string, { ownerToo }: { ownerToo: boolean }) {
  const { tx, actor, permissions } = context;
  const ofThisWorkspace = and(eq(projectUpdate.id, updateId), eq(projectUpdate.workspaceId, actor.workspaceId));
  const [found] = await tx.select({ projectId: projectUpdate.projectId }).from(projectUpdate).where(ofThisWorkspace);
  if (!found) throw new NotFoundException();
  await lockVisibleProject(context, found.projectId);
  // Read again: it may have been deleted while this waited for the project.
  const [current] = await tx.select().from(projectUpdate).where(ofThisWorkspace).for('update');
  if (!current) throw new NotFoundException();
  if (current.authorId !== actor.userId) {
    const owner = ownerToo && isWorkspaceAdmin((await permissions.assertMember(tx, actor)).role);
    if (!owner) throw new ForbiddenException();
  }
  await assertProjectNotArchived(tx, current.projectId);
  return current;
}

export const projectUpdateCreate: MutationHandler<'project_update.create'> = async (args, context) => {
  const { tx, actor } = context;
  await lockVisibleProject(context, args.project_id);
  await assertProjectNotArchived(tx, args.project_id);
  const created = await tx
    .insert(projectUpdate)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      projectId: args.project_id,
      authorId: actor.userId,
      health: args.health,
      body: args.body,
    })
    .onConflictDoNothing({ target: projectUpdate.id })
    .returning({ id: projectUpdate.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'project_update', args.id);
  return {};
};

export const projectUpdateEdit: MutationHandler<'project_update.edit'> = async (args, context) => {
  const { tx } = context;
  const current = await lockUpdate(context, args.project_update_id, { ownerToo: false });
  const health = args.health ?? current.health;
  const body = args.body ?? current.body;
  if (health === current.health && body === current.body) return {};

  await tx.update(projectUpdate).set({ health, body, editedAt: sql`now()` }).where(eq(projectUpdate.id, current.id));
  await changes.upsert(tx, 'project_update', current.id);
  return {};
};

export const projectUpdateDelete: MutationHandler<'project_update.delete'> = async ({ project_update_id }, context) => {
  const { tx } = context;
  const current = await lockUpdate(context, project_update_id, { ownerToo: true });
  const reactions = await tx
    .delete(projectUpdateReaction)
    .where(eq(projectUpdateReaction.projectUpdateId, current.id))
    .returning();
  const comments = await tx
    .delete(projectUpdateComment)
    .where(eq(projectUpdateComment.projectUpdateId, current.id))
    .returning();
  await tx.delete(projectUpdate).where(eq(projectUpdate.id, current.id));
  if (reactions.length > 0) await changes.delete(tx, 'project_update_reaction', reactions);
  if (comments.length > 0) await changes.delete(tx, 'project_update_comment', comments);
  await changes.delete(tx, 'project_update', [current]);
  return {};
};
