import { ForbiddenException } from '@nestjs/common';
import { TRIAGE_PROJECT_NAME } from '@thrustq/shared';
import { and, eq, or } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import {
  invitation,
  issue,
  type ProjectMember,
  project,
  projectMember,
  type Team,
  type TeamMember,
  team,
  teamMember,
  teamStatus,
} from '../../database/schema.js';
import {
  lockForInvitationRevocation,
  revokeInvitations,
  withdrawInvitations,
} from '../../invitation/invitation-access.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleTeam } from './checks.js';
import { clearLostLeads, unassignLostAccess, writeLostAccessChanges } from './lost-access.js';
import { insertProject } from './project.js';

// The team mutations (data-model.md, "Named mutations", online). Who may do what, and what public teams and sub-teams
// mean: docs/architecture/permissions.md. Everything but `team.join` and `team.leave` is for owners and admins.

/** Locks the current workspace memberships of `userIds`; `membership_invalid` when one of them isn't a member. */
async function lockCurrentMembers({ tx, actor, permissions }: MutationContext, userIds: readonly string[]) {
  const found = await permissions.lockCurrentMembers(tx, actor.workspaceId, userIds);
  if (found.length !== new Set(userIds).size) {
    throw new MutationRejection('membership_invalid', 'Only current members of the workspace can join a team');
  }
}

/**
 * Locks every team row of the workspace, in id order, `for no key update`. What changes a team's access or parent
 * takes it, so two such changes can't each pass a check the other one breaks (a second level, a public sub-team of a
 * private team).
 */
async function lockAllTeams(tx: Transaction, workspaceId: string): Promise<void> {
  await tx
    .select({ id: team.id })
    .from(team)
    .where(eq(team.workspaceId, workspaceId))
    .orderBy(team.id)
    .for('no key update');
}

const invalidTeam = (message: string) => new MutationRejection('invalid_team', message);
const PRIVATE_PARENT = 'A sub-team of a private team is private';

/** Inserts the memberships that are missing and returns the new rows' ids. */
async function insertTeamMembers(tx: Transaction, teamId: string, userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const added = await tx
    .insert(teamMember)
    .values(userIds.map((userId) => ({ teamId, userId })))
    .onConflictDoNothing({ target: [teamMember.teamId, teamMember.userId] })
    .returning({ id: teamMember.id });
  return added.map((row) => row.id);
}

/**
 * Those of `userIds` who are not guests, joined to `parentId` too. `forbidden` when the actor can't see the parent: they
 * can't give access to what they don't have.
 */
async function joinParent(
  { tx, actor, permissions }: MutationContext,
  parentId: string,
  userIds: readonly string[],
): Promise<string[]> {
  const roles = await permissions.currentRoles(tx, actor.workspaceId, userIds);
  const joining = userIds.filter((userId) => roles.has(userId) && roles.get(userId) !== 'guest');
  if (joining.length === 0) return [];
  if (!(await permissions.canSeeTeam(tx, actor, parentId))) {
    throw new ForbiddenException('Only someone who can see the parent team can add people to this one');
  }
  return insertTeamMembers(tx, parentId, joining);
}

/**
 * Adds people to a team, and to its parent those who are not guests. Returns the ids of the new membership rows. The
 * caller has locked the team and their workspace memberships.
 */
async function addToTeam(
  context: MutationContext,
  target: Pick<Team, 'id' | 'parentId'>,
  userIds: readonly string[],
): Promise<string[]> {
  const added = await insertTeamMembers(context.tx, target.id, userIds);
  if (added.length === 0 || target.parentId === null) return added;
  return [...added, ...(await joinParent(context, target.parentId, userIds))];
}

async function writeTeamMembers(tx: Transaction, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await changes.upsert(tx, 'team_member', [...ids]);
}

/**
 * `team.create`. Checks: the parent visible, when there is one (step 3), the actor an owner or admin (step 4), then
 * `id_conflict` for either id, `invalid_team` for a parent that has a parent or a public sub-team of a private team,
 * `membership_invalid` for someone in `member_ids` who isn't a current workspace member, `prefix_taken` for a prefix
 * used in the workspace (D4). The team and its Triage project ("Triage", public, D8, D21) point at each other: both
 * ids come with the mutation, and the team's foreign key to the project is deferred to the commit. An owner who
 * creates a team doesn't have to be a member (F4); an admin is made one.
 */
export const teamCreate: MutationHandler<'team.create'> = async (
  { id, name, default_project, member_ids, access = 'private', parent_id = null },
  context,
) => {
  const { tx, actor, permissions } = context;
  if (parent_id !== null) await lockAllTeams(tx, actor.workspaceId);
  const parent = parent_id === null ? null : await permissions.assertCanSeeTeam(tx, actor, parent_id);
  await permissions.assertAdmin(tx, actor);
  const [teamTaken] = await tx.select({ id: team.id }).from(team).where(eq(team.id, id));
  const [projectTaken] = await tx.select({ id: project.id }).from(project).where(eq(project.id, default_project.id));
  if (teamTaken || projectTaken) throw new MutationRejection('id_conflict', 'This id is already in use');
  if (parent?.parentId) throw invalidTeam('A sub-team can’t have sub-teams');
  if (parent?.access === 'private' && access === 'public') throw invalidTeam(PRIVATE_PARENT);
  await lockCurrentMembers(context, [...new Set([...member_ids, actor.userId])].sort());
  // Read again under the lock. A new team is private unless said otherwise: a creator who is not an owner is added, or
  // they would not see what they made.
  const { role } = await permissions.assertAdmin(tx, actor);
  const memberIds = [...new Set(role === 'owner' ? member_ids : [...member_ids, actor.userId])].sort();

  // As in `insertProject`: an id taken by a creation that commits first is found by the insert, not by an error.
  const createdTeam = await tx
    .insert(team)
    .values({
      id,
      workspaceId: actor.workspaceId,
      name,
      access,
      parentId: parent_id,
      defaultProjectId: default_project.id,
    })
    .onConflictDoNothing()
    .returning({ id: team.id });
  if (createdTeam.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await insertProject(context, {
    id: default_project.id,
    workspaceId: actor.workspaceId,
    teamId: id,
    name: TRIAGE_PROJECT_NAME,
    prefix: default_project.prefix,
    access: 'public',
  });
  const members = await addToTeam(context, { id, parentId: parent_id }, memberIds);

  // Parents before the rows that name them, as workspace creation does.
  await changes.upsert(tx, 'team', id);
  // The ones the database gave the new team (`team_default_statuses`).
  const statuses = await tx.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, id));
  await changes.upsert(
    tx,
    'team_status',
    statuses.map((row) => row.id),
  );
  await writeTeamMembers(tx, members);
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
 * `team_member.add`. Checks: the team visible (step 3), the actor an owner or admin (step 4), the person a current
 * member of the workspace (`membership_invalid`), locked until the commit. Adding a member is a no-op. In a sub-team, a
 * person who is not a guest joins the parent too. Gaining access needs no more: the person's next pull bootstraps the
 * team and its projects.
 */
export const teamMemberAdd: MutationHandler<'team_member.add'> = async ({ team_id, user_id }, context) => {
  const current = await lockVisibleTeam(context, team_id);
  await lockCurrentMembers(context, [user_id]);
  await writeTeamMembers(context.tx, await addToTeam(context, current, [user_id]));
  return {};
};

/**
 * `team.join` (#715): the person adds themself to a team they see, which is a public one, or any team for an owner. A
 * guest sees only their own teams, so they can't join one. Joining a team one is in is a no-op.
 */
export const teamJoin: MutationHandler<'team.join'> = async ({ team_id }, context) => {
  const { tx, actor, permissions } = context;
  await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.id, team_id), eq(team.workspaceId, actor.workspaceId)))
    .for('no key update');
  // The membership first: a demotion to guest that runs meanwhile is then seen by the visibility check.
  await lockCurrentMembers(context, [actor.userId]);
  const current = await permissions.assertCanSeeTeam(tx, actor, team_id);
  await writeTeamMembers(tx, await addToTeam(context, current, [actor.userId]));
  return {};
};

/**
 * `team.set_access` (#715). Checks: the team visible (step 3), the actor an owner or admin (step 4), then
 * `invalid_team` for a public sub-team of a private team and for a private team with public sub-teams, and
 * `membership_invalid` for an admin who would shut themself out. Making a team private applies D9 to its projects:
 * whoever can't see them any more is unassigned and no longer leads them, and their next pull purges the team. It also
 * revokes the pending invitations for the team, its sub-teams and their projects, as `project.set_access` does.
 *
 * Lock order: the workspace's invitation lock and the team's projects in id order (both going private), every team
 * row, the projects again, then the issues and the change writer's counter.
 */
export const teamSetAccess: MutationHandler<'team.set_access'> = async ({ team_id, access }, context) => {
  const { tx, actor, permissions } = context;
  if (access === 'private') {
    // Before any row lock (`invitation-access.ts`).
    await lockForInvitationRevocation(tx, actor.workspaceId);
    await lockTeamProjects(tx, actor.workspaceId, [team_id]);
  }
  await lockAllTeams(tx, actor.workspaceId);
  const current = await lockVisibleTeam(context, team_id);
  if (current.access === access) return {};
  if (access === 'public' && current.parentId !== null) {
    const [parent] = await tx.select({ access: team.access }).from(team).where(eq(team.id, current.parentId));
    if (parent?.access === 'private') throw invalidTeam(PRIVATE_PARENT);
  }
  if (access === 'private') {
    const [open] = await tx
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.parentId, team_id), eq(team.access, 'public')))
      .limit(1);
    if (open) throw invalidTeam('Make its sub-teams private first');
    const { role } = await permissions.assertMember(tx, actor);
    const [own] = await tx
      .select({ id: teamMember.id })
      .from(teamMember)
      .where(and(eq(teamMember.teamId, team_id), eq(teamMember.userId, actor.userId)));
    if (role !== 'owner' && !own) {
      throw new MutationRejection('membership_invalid', 'Join the team before you make it private');
    }
  }
  await tx.update(team).set({ access }).where(eq(team.id, team_id));
  if (access === 'public') {
    await changes.upsert(tx, 'team', team_id);
    return {};
  }
  // An invitation to a sub-team adds the person to this team too, and a project's invitation names its team.
  const teamIds = await teamAndSubTeamIds(tx, actor.workspaceId, team_id);
  await revokeInvitations(tx, actor.workspaceId, isAnyUuid(invitation.teamId, teamIds));
  const projectIds = await lockTeamProjects(tx, actor.workspaceId, [team_id]);
  const leadless = await clearLostLeads(tx, isAnyUuid(project.id, projectIds));
  const lost = await unassignLostAccess(tx, actor.userId, issuesOfProjects(projectIds));
  await changes.upsert(tx, 'team', team_id);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  await writeLostAccessChanges(tx, lost);
  return {};
};

/**
 * `team.set_parent` (#715): makes a team a sub-team, or a top-level team again with `null`. Checks: the team and the new
 * parent visible (step 3), the actor an owner or admin (step 4), then `invalid_team`: itself as parent, a parent that is
 * a sub-team, a team that has sub-teams, or a public team under a private one. Its members who are not guests join the
 * parent. Leaving a parent takes no membership away.
 */
export const teamSetParent: MutationHandler<'team.set_parent'> = async ({ team_id, parent_id }, context) => {
  const { tx, actor, permissions } = context;
  await lockAllTeams(tx, actor.workspaceId);
  const current = await permissions.assertCanSeeTeam(tx, actor, team_id);
  const parent =
    parent_id === null || parent_id === current.parentId
      ? null
      : await permissions.assertCanSeeTeam(tx, actor, parent_id);
  await permissions.assertAdmin(tx, actor);
  if (current.parentId === parent_id) return {};
  if (parent) {
    if (parent.id === team_id) throw invalidTeam('A team can’t be its own parent');
    if (parent.parentId !== null) throw invalidTeam('A sub-team can’t have sub-teams');
    const [child] = await tx.select({ id: team.id }).from(team).where(eq(team.parentId, team_id)).limit(1);
    if (child) throw invalidTeam('A team with sub-teams can’t be a sub-team');
    if (parent.access === 'private' && current.access === 'public') throw invalidTeam(PRIVATE_PARENT);
  }

  await tx.update(team).set({ parentId: parent_id }).where(eq(team.id, team_id));
  let joined: string[] = [];
  if (parent) {
    const members = await tx
      .select({ userId: teamMember.userId })
      .from(teamMember)
      .where(eq(teamMember.teamId, team_id));
    const userIds = members.map((row) => row.userId).sort();
    await lockCurrentMembers(context, userIds);
    joined = await joinParent(context, parent.id, userIds);
  }
  await changes.upsert(tx, 'team', team_id);
  await writeTeamMembers(tx, joined);
  return {};
};

/** The team and its sub-teams: what a removal from the team takes the person out of. In id order. */
export async function teamAndSubTeamIds(tx: Transaction, workspaceId: string, teamId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.workspaceId, workspaceId), or(eq(team.id, teamId), eq(team.parentId, teamId))))
    .orderBy(team.id);
  return rows.map((row) => row.id);
}

/**
 * Locks every project of the teams, in id order, `for no key update`. The lock every change that reduces access to a
 * project takes first (README, "Concurrency"): an `issue.move` into one of them or a `project_member.remove` of one
 * waits for it, and several team removals take them in the same order. Returns their ids.
 */
export async function lockTeamProjects(
  tx: Transaction,
  workspaceId: string,
  teamIds: readonly string[],
): Promise<string[]> {
  const rows = await tx
    .select({ id: project.id })
    .from(project)
    .where(and(isAnyUuid(project.teamId, teamIds), eq(project.workspaceId, workspaceId)))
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
 * Deletes the person's membership of the team, of its sub-teams and of their private projects (data-model.md: "A team
 * removal also deletes the person's `project_member` rows in that team"). Someone who isn't in the team itself loses
 * nothing. `teamIds` and `projectIds` are those of `teamAndSubTeamIds`. Writes no change. Shared by
 * `team_member.remove`, `team.leave` and the dry run, so the impact the dialog shows is the impact the removal has.
 */
export async function removeFromTeam(
  tx: Transaction,
  projectIds: readonly string[],
  teamId: string,
  teamIds: readonly string[],
  userId: string,
): Promise<TeamRemoval> {
  const own = await tx
    .delete(teamMember)
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)))
    .returning();
  if (own.length === 0) return { teamMembers: [], projectMembers: [] };
  const subTeams = await tx
    .delete(teamMember)
    .where(and(isAnyUuid(teamMember.teamId, teamIds), eq(teamMember.userId, userId)))
    .returning();
  const projectMembers = await tx
    .delete(projectMember)
    .where(and(isAnyUuid(projectMember.projectId, projectIds), eq(projectMember.userId, userId)))
    .returning();
  return { teamMembers: [...own, ...subTeams], projectMembers };
}

/** The issues of the team's projects: where a team removal can take access away. */
export const issuesOfProjects = (projectIds: readonly string[]) => isAnyUuid(issue.projectId, projectIds);

/**
 * What `team_member.remove` and `team.leave` do: take the person out of the team and its sub-teams and their private
 * projects, then D9: every issue whose assignee can no longer see it is unassigned. An owner keeps seeing everything,
 * and everyone but a guest keeps seeing a public team, so nothing of theirs is unassigned there. The pending
 * invitations to their address for these teams are revoked, and the pending links are closed to the person.
 * `authorize` runs once the rows are locked.
 *
 * Lock order: the workspace's invitation lock (`invitation-access.ts`), the projects in id order (before the checks, as
 * `project_member.remove` does), the team rows, then the projects once more: `project.create` holds the team row, so one
 * that committed while this waited is in the second list, and none can appear after it. Then the issues to unassign and
 * the change writer's counter.
 */
async function takeOutOfTeam(
  context: MutationContext,
  teamId: string,
  userId: string,
  authorize: () => Promise<unknown>,
): Promise<void> {
  const { tx, actor } = context;
  await lockForInvitationRevocation(tx, actor.workspaceId);
  const before = await teamAndSubTeamIds(tx, actor.workspaceId, teamId);
  await lockTeamProjects(tx, actor.workspaceId, before);
  await tx.select({ id: team.id }).from(team).where(isAnyUuid(team.id, before)).orderBy(team.id).for('no key update');
  await authorize();
  const teamIds = await teamAndSubTeamIds(tx, actor.workspaceId, teamId);
  const projectIds = await lockTeamProjects(tx, actor.workspaceId, teamIds);

  const removed = await removeFromTeam(tx, projectIds, teamId, teamIds, userId);
  if (removed.teamMembers.length === 0) return;
  // A project invitation names its team too.
  await withdrawInvitations(tx, actor.workspaceId, userId, { scope: isAnyUuid(invitation.teamId, teamIds) });
  const leadless = await clearLostLeads(tx, isAnyUuid(project.id, projectIds));
  const lost = await unassignLostAccess(tx, actor.userId, issuesOfProjects(projectIds));

  await changes.delete(tx, 'team_member', [...removed.teamMembers]);
  if (leadless.length > 0) await changes.upsert(tx, 'project', leadless);
  if (removed.projectMembers.length > 0) await changes.delete(tx, 'project_member', [...removed.projectMembers]);
  await writeLostAccessChanges(tx, lost);
}

/**
 * `team_member.remove`. Checks: the team visible (step 3), the actor an owner or admin (step 4). Removing someone who
 * isn't a member is a no-op. See `takeOutOfTeam`.
 */
export const teamMemberRemove: MutationHandler<'team_member.remove'> = async ({ team_id, user_id }, context) => {
  await takeOutOfTeam(context, team_id, user_id, () => lockVisibleTeam(context, team_id));
  return {};
};

/** `team.leave` (#715): anyone takes themself out of a team they see. Leaving one they aren't in is a no-op. */
export const teamLeave: MutationHandler<'team.leave'> = async ({ team_id }, context) => {
  const { tx, actor, permissions } = context;
  await takeOutOfTeam(context, team_id, actor.userId, () => permissions.assertCanSeeTeam(tx, actor, team_id));
  return {};
};

/**
 * `team.set_lifecycle_settings` (owners and admins, online): auto-close and auto-archive, both off by default. The job that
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
