import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { invitation, issue, project, projectMember } from '../../database/schema.js';
import { lockForInvitationRevocation, withdrawInvitations } from '../../invitation/invitation-access.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { clearLostLeads, unassignLostAccess, writeLostAccessChanges } from './lost-access.js';
import { assertTeamMembers } from './project.js';

// The members of a private project (data-model.md, "Named mutations": owners and admins, online). A public project has no
// member list (D20), and a private one's members are a subset of its team (D2).

/**
 * Locks the project row, then checks the project visible (step 3), the actor an owner or admin (step 4) and the project private
 * (`membership_invalid`: a public one has no members). The first lock of both mutations, so each runs one at a time
 * with `team_member.remove`, `issue.move` into the project and the other changes of its members.
 *
 * `no key update`, not `update`: a move out of the project holds its issue while the foreign key of its `from` ref
 * takes `key share` on this row, so `update` would deadlock with it.
 */
export async function lockPrivateProject(
  { tx, actor, permissions }: Pick<MutationContext, 'tx' | 'actor' | 'permissions'>,
  projectId: string,
) {
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  const target = await permissions.assertCanSeeProject(tx, actor, projectId);
  await permissions.assertAdmin(tx, actor);
  if (target.access === 'public') throw new MutationRejection('membership_invalid', 'The project is public');
  return target;
}

/**
 * The delete of `project_member.remove`: the person's row in the project, if they have one. Shared with the dry run
 * (`ProjectService.removalImpact`), so the two take the same rows by construction.
 */
export function deleteProjectMember(tx: Transaction, projectId: string, userId: string) {
  return tx
    .delete(projectMember)
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
    .returning();
}

/**
 * `project_member.add`. After the checks of `lockPrivateProject`, the person must be a current member of the workspace
 * and in the project's team (`membership_invalid`), an owner too. Adding a member is a no-op. Gaining access needs no
 * more: the person's next pull bootstraps the project.
 *
 * Lock order: the project row, the person's workspace membership (`for share`), then the change writer's counter. The
 * project row keeps the team membership as it was checked: `team_member.remove` locks every project of the team before
 * it deletes anything. It doesn't take the team row (README, "Concurrency").
 */
export const projectMemberAdd: MutationHandler<'project_member.add'> = async ({ project_id, user_id }, context) => {
  const { tx } = context;
  const target = await lockPrivateProject(context, project_id);
  await assertTeamMembers(context, target.teamId, [user_id]);

  const added = await tx
    .insert(projectMember)
    .values({ projectId: project_id, userId: user_id })
    .onConflictDoNothing({ target: [projectMember.projectId, projectMember.userId] })
    .returning({ id: projectMember.id });
  if (added.length === 0) return {};
  await changes.upsert(
    tx,
    'project_member',
    added.map((row) => row.id),
  );
  return {};
};

/**
 * `project_member.remove`. After the checks of `lockPrivateProject`, removing someone who isn't a member is a no-op.
 * Then D9: issues of the project assigned to someone who can no longer see it are unassigned. An owner keeps seeing it,
 * so nothing of theirs is unassigned. The pending invitations to their address for the project are revoked, and the
 * pending links for it are closed to the person.
 *
 * Lock order: the workspace's invitation lock (`invitation-access.ts`), the project row, so an `issue.move` into the project can't run at the same time (each would miss
 * the other's write, and D9 would be skipped), then the issues to unassign in id order, then the change writer's
 * counter.
 */
export const projectMemberRemove: MutationHandler<'project_member.remove'> = async (
  { project_id, user_id },
  context,
) => {
  const { tx, actor } = context;
  await lockForInvitationRevocation(tx, actor.workspaceId);
  await lockPrivateProject(context, project_id);

  const removed = await deleteProjectMember(tx, project_id, user_id);
  if (removed.length === 0) return {};
  await withdrawInvitations(tx, actor.workspaceId, user_id, { scope: eq(invitation.projectId, project_id) });
  const leadless = await clearLostLeads(tx, eq(project.id, project_id));
  const lost = await unassignLostAccess(tx, actor.userId, eq(issue.projectId, project_id));

  await changes.delete(tx, 'project_member', removed);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  await writeLostAccessChanges(tx, lost);
  return {};
};
