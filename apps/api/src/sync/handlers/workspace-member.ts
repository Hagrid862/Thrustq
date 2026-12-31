import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { canManageRole, isWorkspaceAdmin } from '@thrustq/shared';
import { and, count, eq, isNull, ne, type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  apiToken,
  document,
  documentComment,
  documentTemplate,
  initiative,
  initiativeProject,
  initiativeUpdate,
  invitation,
  issue,
  issueTemplate,
  type ProjectMember,
  pageNotification,
  pageSubscription,
  project,
  projectMember,
  type TeamMember,
  team,
  teamMember,
  type WorkspaceMember,
  workspace,
  workspaceMember,
} from '../../database/schema.js';
import {
  lockForInvitationRevocation,
  revokeInvitations,
  sentBy,
  withdrawInvitations,
} from '../../invitation/invitation-access.js';
import { visibleProjectIdsOf } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { clearLostLeads, unassignLostAccess, writeLostAccessChanges } from './lost-access.js';

// The workspace member mutations (data-model.md, "Named mutations", online): `workspace_member.set_role` and
// `workspace_member.remove` for owners and admins (an admin never touches an owner, docs/architecture/permissions.md),
// and `workspace.leave` for anyone (#700). All keep at least one owner (D10) and apply D9: what the person can no longer
// see is unassigned. The list of members needs no endpoint: `workspace_member` and `user` rows reach current members
// through sync (data-model.md, "Sync scopes").

/** The projects of the workspace the person leads: where losing access takes the lead away. */
const projectsLedBy = (workspaceId: string, userId: string): SQL =>
  and(eq(project.workspaceId, workspaceId), eq(project.leadId, userId)) as SQL;

/** The issues of this workspace assigned to `userId`: where losing access can unassign something. */
export const issuesAssignedInWorkspace = (workspaceId: string, userId: string): SQL =>
  and(
    eq(issue.assigneeId, userId),
    sql`${issue.projectId} in (select ${project.id} from ${project} where ${project.workspaceId} = ${workspaceId})`,
  ) as SQL;

/**
 * Locks the projects `userId` can see in the workspace, in id order, `for no key update`: the lock every change that
 * reduces access to a project takes first (README, "Concurrency"). An `issue.move` into one of them waits for it, so
 * it can't assign or move an issue to the person while this unassigns theirs. An owner sees every project, a member
 * only the ones through their teams and private projects.
 */
export async function lockVisibleProjects(tx: Transaction, workspaceId: string, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.workspaceId, workspaceId), sql`${project.id} in (${visibleProjectIdsOf(userId)})`))
    .orderBy(project.id)
    .for('no key update');
  return rows.map((row) => row.id);
}

/** What taking someone out of the workspace deleted and changed. */
export interface WorkspaceRemoval {
  readonly member: WorkspaceMember;
  readonly teamMembers: readonly TeamMember[];
  readonly projectMembers: readonly ProjectMember[];
}

/**
 * Sets `removed_at` on the person's membership and deletes their team and private project memberships in this
 * workspace (data-model.md: "Sets `removed_at`, deletes their team and project memberships"), and revokes their API
 * tokens for it. The role stays, and so do their comments, Activity and created issues (D9). Writes no change. Shared by `workspace_member.remove` and
 * its dry run, so the impact the dialog shows is the impact the removal has.
 */
export async function removeFromWorkspace(
  tx: Transaction,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceRemoval> {
  const [member] = await tx
    .update(workspaceMember)
    .set({ removedAt: sql`now()` })
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)))
    .returning();
  if (!member) throw new Error(`User ${userId} has no membership of workspace ${workspaceId}`);
  const teamMembers = await tx
    .delete(teamMember)
    .where(
      and(
        eq(teamMember.userId, userId),
        sql`${teamMember.teamId} in (select ${team.id} from ${team} where ${team.workspaceId} = ${workspaceId})`,
      ),
    )
    .returning();
  const projectMembers = await tx
    .delete(projectMember)
    .where(
      and(
        eq(projectMember.userId, userId),
        sql`${projectMember.projectId} in (select ${project.id} from ${project} where ${project.workspaceId} = ${workspaceId})`,
      ),
    )
    .returning();
  // Their tokens for this workspace end with the membership: joining again must not bring back a token that was made,
  // and may have leaked, before the removal.
  await tx
    .update(apiToken)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiToken.userId, userId), eq(apiToken.workspaceId, workspaceId), isNull(apiToken.revokedAt)));
  return { member, teamMembers, projectMembers };
}

/**
 * Locks the workspace row (`no key update`, as `workspace.rename` does), checks the actor an owner or admin once more,
 * and then locks the person's membership and returns it, with the actor's role. D10: two owners demoting or removing
 * each other, or the last two owners at once, run one at a time; the second then finds the first's commit: it may no
 * longer do this (forbidden), or the count of owners that remain is read after it. Not found when the person has never
 * been in this workspace (the same as a person who doesn't exist). `forbidden` for an admin on an owner.
 */
async function lockMember(
  { tx, actor, permissions }: MutationContext,
  userId: string,
): Promise<{ member: WorkspaceMember; actorRole: WorkspaceMember['role'] }> {
  const workspaceId = actor.workspaceId;
  await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for('no key update');
  const { role: actorRole } = await permissions.assertAdmin(tx, actor);
  const [member] = await tx
    .select()
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)))
    .for('update');
  if (!member) throw new NotFoundException();
  if (!canManageRole(actorRole, member.role)) throw new ForbiddenException('Only an owner can change an owner');
  return { member, actorRole };
}

/** Takes the initiatives the person owns off them. Returns their ids, for the change writer. */
async function clearOwnedInitiatives(tx: Transaction, workspaceId: string, userId: string): Promise<string[]> {
  const rows = await tx
    .update(initiative)
    .set({ ownerId: null })
    .where(and(eq(initiative.workspaceId, workspaceId), eq(initiative.ownerId, userId)))
    .returning({ id: initiative.id });
  return rows.map((row) => row.id);
}

/**
 * The initiatives, their projects and their updates. No row locks, as in `resendDocuments`: a `key share` here would
 * wait for a delete that holds its row and itself waits for the counter this transaction holds.
 */
async function resendInitiatives(tx: Transaction, workspaceId: string): Promise<void> {
  const goals = await tx
    .select({ id: initiative.id })
    .from(initiative)
    .where(eq(initiative.workspaceId, workspaceId))
    .orderBy(initiative.id);
  const links = await tx
    .select({ id: initiativeProject.id })
    .from(initiativeProject)
    .where(eq(initiativeProject.workspaceId, workspaceId))
    .orderBy(initiativeProject.id);
  const reports = await tx
    .select({ id: initiativeUpdate.id })
    .from(initiativeUpdate)
    .where(eq(initiativeUpdate.workspaceId, workspaceId))
    .orderBy(initiativeUpdate.id);
  for (const [entity, rows] of [
    ['initiative', goals],
    ['initiative_project', links],
    ['initiative_update', reports],
  ] as const) {
    if (rows.length === 0) continue;
    await changes.upsert(
      tx,
      entity,
      rows.map((row) => row.id),
    );
  }
}

/**
 * Writes the rows a guest doesn't get, again: the people, the workspace templates and documents, the initiatives, and
 * the person's own notifications and subscriptions of those. For someone who stops being a guest, whose next pull then
 * brings what they were never sent.
 *
 * The caller holds the workspace's counter already, so nothing here may lock a row or another workspace's counter: a
 * writer that holds it and waits for this counter would deadlock.
 */
export async function resendHiddenFromGuests(tx: Transaction, workspaceId: string, userId: string): Promise<void> {
  const members = await tx
    .select({ id: workspaceMember.id, userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(eq(workspaceMember.workspaceId, workspaceId))
    .orderBy(workspaceMember.id);
  const templates = await tx
    .select({ id: issueTemplate.id })
    .from(issueTemplate)
    .where(
      and(eq(issueTemplate.workspaceId, workspaceId), isNull(issueTemplate.teamId), isNull(issueTemplate.projectId)),
    )
    .orderBy(issueTemplate.id);
  await changes.usersResent(
    tx,
    workspaceId,
    members.map((row) => row.userId),
  );
  await changes.upsert(
    tx,
    'workspace_member',
    members.map((row) => row.id),
  );
  if (templates.length > 0) {
    await changes.upsert(
      tx,
      'issue_template',
      templates.map((row) => row.id),
    );
  }
  const documentTemplates = await tx
    .select({ id: documentTemplate.id })
    .from(documentTemplate)
    .where(and(eq(documentTemplate.workspaceId, workspaceId), isNull(documentTemplate.teamId)))
    .orderBy(documentTemplate.id);
  if (documentTemplates.length > 0) {
    await changes.upsert(
      tx,
      'document_template',
      documentTemplates.map((row) => row.id),
    );
  }
  await resendInitiatives(tx, workspaceId);
  await resendDocuments(tx, workspaceId);
  await resendOwnPageRows(tx, workspaceId, userId);
}

/** The person's notifications and subscriptions of initiatives and documents. */
async function resendOwnPageRows(tx: Transaction, workspaceId: string, userId: string): Promise<void> {
  const notes = await tx
    .select({ id: pageNotification.id })
    .from(pageNotification)
    .where(and(eq(pageNotification.workspaceId, workspaceId), eq(pageNotification.userId, userId)))
    .orderBy(pageNotification.id);
  const choices = await tx
    .select({ id: pageSubscription.id })
    .from(pageSubscription)
    .where(and(eq(pageSubscription.workspaceId, workspaceId), eq(pageSubscription.userId, userId)))
    .orderBy(pageSubscription.id);
  if (notes.length > 0) {
    await changes.upsert(
      tx,
      'page_notification',
      notes.map((row) => row.id),
    );
  }
  if (choices.length > 0) {
    await changes.upsert(
      tx,
      'page_subscription',
      choices.map((row) => row.id),
    );
  }
}

/**
 * The documents of the workspace and their comments, without those in the trash and the deleted ones. No row locks: the
 * changes above hold the workspace's counter, so no other writer commits before this one does.
 */
async function resendDocuments(tx: Transaction, workspaceId: string): Promise<void> {
  const ofWorkspace = and(
    eq(document.workspaceId, workspaceId),
    isNull(document.teamId),
    isNull(document.projectId),
    isNull(document.deletedAt),
  );
  const documents = await tx.select({ id: document.id }).from(document).where(ofWorkspace).orderBy(document.id);
  if (documents.length === 0) return;
  const comments = await tx
    .select({ id: documentComment.id })
    .from(documentComment)
    .innerJoin(document, eq(document.id, documentComment.documentId))
    .where(and(ofWorkspace, isNull(documentComment.deletedAt)))
    .orderBy(documentComment.id);
  await changes.upsert(
    tx,
    'document',
    documents.map((row) => row.id),
  );
  if (comments.length > 0) {
    await changes.upsert(
      tx,
      'document_comment',
      comments.map((row) => row.id),
    );
  }
}

/** D10: refuses when no other current owner would remain after `member` stops being one. */
async function assertAnotherOwner(tx: Transaction, workspaceId: string, member: WorkspaceMember): Promise<void> {
  if (member.role !== 'owner' || member.removedAt) return;
  const [others] = await tx
    .select({ owners: count() })
    .from(workspaceMember)
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.role, 'owner'),
        isNull(workspaceMember.removedAt),
        ne(workspaceMember.userId, member.userId),
      ),
    );
  if (!others || others.owners === 0) {
    throw new MutationRejection('last_owner', 'A workspace needs at least one owner');
  }
}

/**
 * `workspace_member.set_role`. Checks: the actor an owner or admin, and only an owner for the role `owner` (step 4), then
 * the person: not found for someone who was never in the workspace, `forbidden` for an admin on an owner,
 * `membership_invalid` for a former member (a role belongs to a current membership), and `last_owner` for demoting the
 * only owner (D10), the actor themselves included. The same role is a no-op.
 *
 * Losing access (an owner to any other role, anyone to guest) applies D9: the person sees only what their new role
 * gives them, so the issues assigned to them in projects they no longer see are unassigned, each with an Activity entry.
 * A new role that can't invite revokes the pending invitations the person sent; an admin's owner invitations too.
 * Someone who stops being a guest is sent the rows a guest doesn't get.
 *
 * Lock order: the workspace's invitation lock (`invitation-access.ts`), the projects the person sees now (before the
 * checks, as every access reduction does), the workspace row, the person's membership, their issues in id order, then
 * the change writer's counter. Both locks come before we know the role is a change; only a new owner, which reduces
 * nothing, skips them.
 */
export const workspaceMemberSetRole: MutationHandler<'workspace_member.set_role'> = async (
  { user_id, role },
  context,
) => {
  const { tx, actor, permissions } = context;
  const { role: actorRole } = await permissions.assertAdmin(tx, actor);
  if (!canManageRole(actorRole, role)) throw new ForbiddenException('Only an owner can make an owner');
  if (role !== 'owner') {
    await lockForInvitationRevocation(tx, actor.workspaceId);
    await lockVisibleProjects(tx, actor.workspaceId, user_id);
  }
  const { member, actorRole: roleNow } = await lockMember(context, user_id);
  // Once more: an owner demoted to admin while this waited for the lock must not still make an owner.
  if (!canManageRole(roleNow, role)) throw new ForbiddenException('Only an owner can make an owner');
  if (member.removedAt) throw new MutationRejection('membership_invalid', 'The person is no longer in the workspace');
  if (member.role === role) return {};
  if (role !== 'owner') await assertAnotherOwner(tx, actor.workspaceId, member);

  await tx.update(workspaceMember).set({ role }).where(eq(workspaceMember.id, member.id));
  if (!isWorkspaceAdmin(role)) await revokeInvitations(tx, actor.workspaceId, sentBy(user_id));
  else if (role === 'admin') {
    await revokeInvitations(tx, actor.workspaceId, and(sentBy(user_id), eq(invitation.role, 'owner')) as SQL);
  }
  // A guest sees no initiative, so owns none (#709, #715). Before the first change, as in `takeOut`.
  const ownerless = role === 'guest' ? await clearOwnedInitiatives(tx, actor.workspaceId, user_id) : [];
  const losesAccess = (member.role === 'owner' && role !== 'owner') || role === 'guest';
  const leadless = losesAccess ? await clearLostLeads(tx, projectsLedBy(actor.workspaceId, user_id)) : [];
  const lost = losesAccess
    ? await unassignLostAccess(tx, actor.userId, issuesAssignedInWorkspace(actor.workspaceId, user_id))
    : { issueIds: [], markers: [], eventIds: [] };

  await changes.upsert(tx, 'workspace_member', member.id);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  if (ownerless.length > 0) await changes.upsert(tx, 'initiative', ownerless);
  await writeLostAccessChanges(tx, lost);
  if (member.role === 'guest') await resendHiddenFromGuests(tx, actor.workspaceId, user_id);
  return {};
};

/**
 * `workspace_member.remove`. Checks: the actor an owner or admin (step 4), then the person as in `set_role`; removing a former
 * member is a no-op (two owners doing it at once). `last_owner` for removing the only owner, which is also how an
 * owner leaving alone is refused (D10, F15). An owner may remove themselves when another owner remains: their later
 * mutations in the same push are then `not_found`, as the protocol says.
 *
 * Sets `removed_at`, deletes their team and project memberships, then D9: every issue assigned to them is unassigned
 * with an Activity entry. The pending invitations they sent or were sent are revoked, and the pending links are closed
 * to them. Their comments and Activity stay. Their sessions stay too (data-model.md): the next pull or
 * push is `404 not_found`, and the client deletes its local copy.
 *
 * Lock order: as `set_role`, the projects first.
 */
export const workspaceMemberRemove: MutationHandler<'workspace_member.remove'> = async ({ user_id }, context) => {
  const { tx, actor, permissions } = context;
  await permissions.assertAdmin(tx, actor);
  await lockForInvitationRevocation(tx, actor.workspaceId);
  await lockVisibleProjects(tx, actor.workspaceId, user_id);
  const { member } = await lockMember(context, user_id);
  if (member.removedAt) return {};
  await assertAnotherOwner(tx, actor.workspaceId, member);

  await takeOut(context, user_id);
  return {};
};

/**
 * What leaving and being removed do to a person, after the locks and the checks: the membership ends, their team and
 * project memberships go, the pending invitations they sent or were sent are revoked, the pending links are closed to
 * them, and their issues are unassigned (D9).
 */
async function takeOut({ tx, actor }: MutationContext, userId: string): Promise<void> {
  const removed = await removeFromWorkspace(tx, actor.workspaceId, userId);
  await withdrawInvitations(tx, actor.workspaceId, userId, { alsoRevoke: sentBy(userId) });
  const leadless = await clearLostLeads(tx, projectsLedBy(actor.workspaceId, userId));
  // Someone outside the workspace owns no initiative (#709). Initiatives of a demoted owner stay theirs. Before the
  // first change: a write to one of these initiatives holds its row and then takes the change writer's counter.
  const ownerless = await clearOwnedInitiatives(tx, actor.workspaceId, userId);
  const lost = await unassignLostAccess(tx, actor.userId, issuesAssignedInWorkspace(actor.workspaceId, userId));

  await changes.upsert(tx, 'workspace_member', removed.member.id);
  if (removed.teamMembers.length > 0) await changes.delete(tx, 'team_member', [...removed.teamMembers]);
  if (removed.projectMembers.length > 0) await changes.delete(tx, 'project_member', [...removed.projectMembers]);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  if (ownerless.length > 0) await changes.upsert(tx, 'initiative', ownerless);
  await writeLostAccessChanges(tx, lost);
}

/**
 * `workspace.leave` (any member, online, #700): the person takes themselves out, as `workspace_member.remove` would.
 * The only owner can't (`last_owner`, D10): they make someone else an owner first, or delete the workspace. Their next
 * pull is `404 not_found` and the client deletes its local copy.
 *
 * Lock order: as `workspace_member.remove`.
 */
export const workspaceLeave: MutationHandler<'workspace.leave'> = async (_args, context) => {
  const { tx, actor, permissions } = context;
  await lockForInvitationRevocation(tx, actor.workspaceId);
  await lockVisibleProjects(tx, actor.workspaceId, actor.userId);
  await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, actor.workspaceId)).for('no key update');
  // Read again under the lock: an owner may have removed them, or demoted them, meanwhile.
  await permissions.assertMember(tx, actor);
  const [member] = await tx
    .select()
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, actor.workspaceId), eq(workspaceMember.userId, actor.userId)))
    .for('update');
  if (!member) throw new NotFoundException();
  await assertAnotherOwner(tx, actor.workspaceId, member);
  await takeOut(context, actor.userId);
  return {};
};
