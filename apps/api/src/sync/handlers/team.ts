import { TRIAGE_PROJECT_NAME } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import {
  invitation,
  issue,
  type ProjectMember,
  project,
  projectMember,
  type TeamMember,
  team,
  teamMember,
  teamStatus,
} from '../../database/schema.js';
import { lockForInvitationRevocation, withdrawInvitations } from '../../invitation/invitation-access.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleTeam } from './checks.js';
import { clearLostLeads, unassignLostAccess, writeLostAccessChanges } from './lost-access.js';
import { insertProject } from './project.js';

// The team mutations (data-model.md, "Named mutations": owners only, online). `team.create` follows workspace
// creation for the team and its Triage project; `team_member.remove` applies D9 to every project of the team.

/** Locks the current workspace memberships of `userIds`; `membership_invalid` when one of them isn't a member. */
async function lockCurrentMembers({ tx, actor, permissions }: MutationContext, userIds: readonly string[]) {
  const found = await permissions.lockCurrentMembers(tx, actor.workspaceId, userIds);
  if (found.length !== new Set(userIds).size) {
    throw new MutationRejection('membership_invalid', 'Only current members of the workspace can join a team');
  }
}

/**
 * `team.create`. Checks: the actor an owner (step 4; it names no row to see), then `id_conflict` for either id,
 * `membership_invalid` for someone in `member_ids` who isn't a current workspace member, `prefix_taken` for a prefix
 * used in the workspace (D4). The team and its Triage project ("Triage", public, D8, D21) point at each other: both
 * ids come with the mutation, and the team's foreign key to the project is deferred to the commit. The creator
 * doesn't have to be a member (F4): owners see every team.
 */
export const teamCreate: MutationHandler<'team.create'> = async (
  { id, name, default_project, member_ids },
  context,
) => {
  const { tx, actor, permissions } = context;
  await permissions.assertOwner(tx, actor);
  const [teamTaken] = await tx.select({ id: team.id }).from(team).where(eq(team.id, id));
  const [projectTaken] = await tx.select({ id: project.id }).from(project).where(eq(project.id, default_project.id));
  if (teamTaken || projectTaken) throw new MutationRejection('id_conflict', 'This id is already in use');
  const memberIds = [...new Set(member_ids)].sort();
  await lockCurrentMembers(context, memberIds);

  // As in `insertProject`: an id taken by a creation that commits first is found by the insert, not by an error.
  const createdTeam = await tx
    .insert(team)
    .values({ id, workspaceId: actor.workspaceId, name, defaultProjectId: default_project.id })
    .onConflictDoNothing()
    .returning({ id: team.id });
  if (createdTeam.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await insertProject(tx, {
    id: default_project.id,
    workspaceId: actor.workspaceId,
    teamId: id,
    name: TRIAGE_PROJECT_NAME,
    prefix: default_project.prefix,
    access: 'public',
  });
  const members =
    memberIds.length === 0
      ? []
      : await tx
          .insert(teamMember)
          .values(memberIds.map((userId) => ({ teamId: id, userId })))
          .returning({ id: teamMember.id });

  // Parents before the rows that name them, as workspace creation does.
  await changes.upsert(tx, 'team', id);
  // The ones the database gave the new team (`team_default_statuses`).
  const statuses = await tx.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, id));
  await changes.upsert(
    tx,
    'team_status',
    statuses.map((row) => row.id),
  );
  if (members.length > 0) {
    await changes.upsert(
      tx,
      'team_member',
      members.map((row) => row.id),
    );
  }
  await changes.upsert(tx, 'project', default_project.id);
  return {};
};

/** `team.rename`. The Triage project's prefix stays (D21). The same name is a no-op. */
export const teamRename: MutationHandler<'team.rename'> = async ({ team_id, name }, context) => {
  const current = await lockVisibleTeam(context, team_id);
  if (current.name === name) return {};
  await context.tx.update(team).set({ name }).where(eq(team.id, team_id));
  await changes.upsert(context.tx, 'team', team_id);
  return {};
};

/** `team.set_estimate_scale`. Estimates already set are kept, whatever the new scale. The same scale is a no-op. */
export const teamSetEstimateScale: MutationHandler<'team.set_estimate_scale'> = async ({ team_id, scale }, context) => {
  const current = await lockVisibleTeam(context, team_id);
  if (current.estimateScale === scale) return {};
  await context.tx.update(team).set({ estimateScale: scale }).where(eq(team.id, team_id));
  await changes.upsert(context.tx, 'team', team_id);
  return {};
};

/** `team.set_triage`. Issues already in triage stay there, whichever way it goes. The same setting is a no-op. */
export const teamSetTriage: MutationHandler<'team.set_triage'> = async ({ team_id, enabled }, context) => {
  const current = await lockVisibleTeam(context, team_id);
  if (current.triageEnabled === enabled) return {};
  await context.tx.update(team).set({ triageEnabled: enabled }).where(eq(team.id, team_id));
  await changes.upsert(context.tx, 'team', team_id);
  return {};
};

/**
 * `team.set_sla_rules`. A key left out keeps its value. The rules apply to issues created, given another priority or
 * moved to the team from now on: no issue is rewritten.
 */
export const teamSetSlaRules: MutationHandler<'team.set_sla_rules'> = async (
  { team_id, urgent, high, medium, low },
  context,
) => {
  const current = await lockVisibleTeam(context, team_id);
  const next = {
    slaUrgentHours: urgent === undefined ? current.slaUrgentHours : urgent,
    slaHighHours: high === undefined ? current.slaHighHours : high,
    slaMediumHours: medium === undefined ? current.slaMediumHours : medium,
    slaLowHours: low === undefined ? current.slaLowHours : low,
  };
  if (Object.entries(next).every(([key, value]) => current[key as keyof typeof next] === value)) return {};
  await context.tx.update(team).set(next).where(eq(team.id, team_id));
  await changes.upsert(context.tx, 'team', team_id);
  return {};
};

/**
 * `team_member.add`. Checks: the team visible (step 3), the actor an owner (step 4), the person a current member of
 * the workspace (`membership_invalid`), locked until the commit. Adding a member is a no-op. Gaining access needs no
 * more: the person's next pull bootstraps the team and its projects.
 */
export const teamMemberAdd: MutationHandler<'team_member.add'> = async ({ team_id, user_id }, context) => {
  const { tx } = context;
  await lockVisibleTeam(context, team_id);
  await lockCurrentMembers(context, [user_id]);
  const added = await tx
    .insert(teamMember)
    .values({ teamId: team_id, userId: user_id })
    .onConflictDoNothing({ target: [teamMember.teamId, teamMember.userId] })
    .returning({ id: teamMember.id });
  if (added.length === 0) return {};
  await changes.upsert(
    tx,
    'team_member',
    added.map((row) => row.id),
  );
  return {};
};

/**
 * Locks every project of the team, in id order, `for no key update`. The lock every change that reduces access to a
 * project takes first (README, "Concurrency"): an `issue.move` into one of them or a `project_member.remove` of one
 * waits for it, and several team removals take them in the same order. Returns their ids.
 */
export async function lockTeamProjects(tx: Transaction, workspaceId: string, teamId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.teamId, teamId), eq(project.workspaceId, workspaceId)))
    .orderBy(project.id)
    .for('no key update');
  return rows.map((row) => row.id);
}

/** What taking someone out of a team deleted. */
export interface TeamRemoval {
  readonly teamMembers: readonly TeamMember[];
  readonly projectMembers: readonly ProjectMember[];
}

/**
 * Deletes the person's membership of the team and of the team's private projects (data-model.md: "A team removal
 * also deletes the person's `project_member` rows in that team"). Writes no change. Shared by `team_member.remove` and
 * its dry run, so the impact the dialog shows is the impact the removal has.
 */
export async function removeFromTeam(
  tx: Transaction,
  projectIds: readonly string[],
  teamId: string,
  userId: string,
): Promise<TeamRemoval> {
  const teamMembers = await tx
    .delete(teamMember)
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)))
    .returning();
  if (teamMembers.length === 0) return { teamMembers, projectMembers: [] };
  const projectMembers = await tx
    .delete(projectMember)
    .where(and(isAnyUuid(projectMember.projectId, projectIds), eq(projectMember.userId, userId)))
    .returning();
  return { teamMembers, projectMembers };
}

/** The issues of the team's projects: where a team removal can take access away. */
export const issuesOfProjects = (projectIds: readonly string[]) => isAnyUuid(issue.projectId, projectIds);

/**
 * `team_member.remove`. Checks: the team visible (step 3), the actor an owner (step 4). Removing someone who isn't a
 * member is a no-op. Removes their memberships of the team's private projects too, then D9: every issue of the team's
 * projects whose assignee can no longer see it is unassigned. An owner keeps seeing everything, so nothing of theirs
 * is unassigned. The pending invitations to their address for the team and its projects are revoked, and
 * the pending links for them are closed to the person.
 *
 * Lock order: the workspace's invitation lock (`invitation-access.ts`), the team's projects in id order (before the checks, as `project_member.remove` does), the team row, then
 * the projects once more: `project.create` holds the team row, so one that committed while this waited is in the second
 * list, and none can appear after it. Then the issues to unassign and the change writer's counter.
 */
export const teamMemberRemove: MutationHandler<'team_member.remove'> = async ({ team_id, user_id }, context) => {
  const { tx, actor } = context;
  await lockForInvitationRevocation(tx, actor.workspaceId);
  await lockTeamProjects(tx, actor.workspaceId, team_id);
  await lockVisibleTeam(context, team_id);
  const projectIds = await lockTeamProjects(tx, actor.workspaceId, team_id);

  const removed = await removeFromTeam(tx, projectIds, team_id, user_id);
  if (removed.teamMembers.length === 0) return {};
  // A project invitation names its team too.
  await withdrawInvitations(tx, actor.workspaceId, user_id, { scope: eq(invitation.teamId, team_id) });
  const leadless = await clearLostLeads(tx, isAnyUuid(project.id, projectIds));
  const lost = await unassignLostAccess(tx, actor.userId, issuesOfProjects(projectIds));

  await changes.delete(tx, 'team_member', [...removed.teamMembers]);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  if (removed.projectMembers.length > 0) await changes.delete(tx, 'project_member', [...removed.projectMembers]);
  await writeLostAccessChanges(tx, lost);
  return {};
};

/**
 * `team.set_lifecycle_settings` (owners only, online): auto-close and auto-archive, both off by default. The job that
 * applies them records its changes as the owner who last set them (`lifecycle_settings_by`). Nothing is closed or
 * archived here: the next run of the job does it.
 */
export const teamSetLifecycleSettings: MutationHandler<'team.set_lifecycle_settings'> = async (args, context) => {
  const { tx, actor } = context;
  const current = await lockVisibleTeam(context, args.team_id);
  const autoCloseMonths = args.auto_close_months === undefined ? current.autoCloseMonths : args.auto_close_months;
  const autoArchiveMonths =
    args.auto_archive_months === undefined ? current.autoArchiveMonths : args.auto_archive_months;
  if (autoCloseMonths === current.autoCloseMonths && autoArchiveMonths === current.autoArchiveMonths) return {};

  await tx
    .update(team)
    .set({ autoCloseMonths, autoArchiveMonths, lifecycleSettingsBy: actor.userId })
    .where(eq(team.id, args.team_id));
  await changes.upsert(tx, 'team', args.team_id);
  return {};
};
