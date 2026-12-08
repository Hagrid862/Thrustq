import { and, eq } from 'drizzle-orm';
import { issue, project, projectMember } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';
import { unassignLostAccess, writeLostAccessChanges } from './lost-access.js';

/**
 * `project_member.remove` (owners only, online). Checks: the project visible (step 3), the actor an owner (step 4),
 * the project private (a public one has no members: `membership_invalid`). Removing someone who isn't a member is a
 * no-op. Then D9: issues of the project assigned to someone who can no longer see it are unassigned.
 *
 * Lock order: the project row first, so an `issue.move` into the project can't run at the same time (each would miss
 * the other's write, and D9 would be skipped), then the issues to unassign, then the change writer's counter.
 * `no key update`, not `update`: a move out of the project holds its issue while the foreign key of its `from` ref
 * takes `key share` on this row, so `update` would deadlock with it.
 */
export const projectMemberRemove: MutationHandler<'project_member.remove'> = async (
  { project_id, user_id },
  { tx, actor, permissions },
) => {
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, project_id), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  const target = await permissions.assertCanSeeProject(tx, actor, project_id);
  await permissions.assertOwner(tx, actor);
  if (target.access === 'public') throw new MutationRejection('membership_invalid', 'The project is public');

  const removed = await tx
    .delete(projectMember)
    .where(and(eq(projectMember.projectId, project_id), eq(projectMember.userId, user_id)))
    .returning();
  if (removed.length === 0) return {};
  const lost = await unassignLostAccess(tx, actor.userId, eq(issue.projectId, project_id));

  await changes.delete(tx, 'project_member', removed);
  await writeLostAccessChanges(tx, lost);
  return {};
};
