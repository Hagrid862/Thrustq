import { and, eq, sql } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import {
  invitation,
  issue,
  type NewProject,
  type ProjectMember,
  project,
  projectMember,
  team,
  teamMember,
} from '../../database/schema.js';
import { lockForInvitationRevocation, revokeInvitations } from '../../invitation/invitation-access.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleProject, lockVisibleTeam } from './checks.js';
import { clearLostLeads, unassignLostAccess, writeLostAccessChanges } from './lost-access.js';

// `project.create`, `project.rename`, `project.set_access`, `project.archive` and `project.unarchive` (data-model.md,
// "Named mutations": owners and admins, online). No mutation changes a project's prefix (D15) or team (D12), or deletes a
// project; `project.spec.ts` fails when the contract gains one.

type InsertedProject = NewProject & { readonly id: string };

/**
 * Inserts a project, or rejects with `id_conflict` (the id is in use) or `prefix_taken` (D4). Both are found by the
 * insert itself, not by an error: it waits for a creation that holds the id or the prefix and commits first.
 *
 * The `prefix_taken` message names who has the prefix (F4: "WEB is already used by Web Platform"): the project, or for
 * a team's Triage project the team. Only to someone who sees it: an admin may not (docs/architecture/permissions.md).
 */
export async function insertProject(
  { tx, actor, permissions }: MutationContext,
  values: InsertedProject,
): Promise<void> {
  // No conflict target: the primary key and the prefix constraint both count.
  const created = await tx.insert(project).values(values).onConflictDoNothing().returning({ id: project.id });
  if (created.length > 0) return;
  const [sameId] = await tx.select({ id: project.id }).from(project).where(eq(project.id, values.id));
  if (sameId) throw new MutationRejection('id_conflict', 'This id is already in use');
  const [holder] = await tx
    .select({ id: project.id, name: project.name, teamName: team.name, triageId: team.defaultProjectId })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(and(eq(project.workspaceId, values.workspaceId), eq(project.prefix, values.prefix)));
  if (!holder) throw new Error(`Project ${values.id} was not written`);
  if (!(await permissions.canSeeProject(tx, actor, holder.id))) {
    throw new MutationRejection('prefix_taken', `${values.prefix} is already in use`);
  }
  const name = holder.id === holder.triageId ? holder.teamName : holder.name;
  throw new MutationRejection('prefix_taken', `${values.prefix} is already used by ${name}`);
}

/**
 * `membership_invalid` unless every one of `userIds` is a current member of the workspace and in the team (D2: a
 * private project's members are a subset of the team). Their workspace memberships are locked until the commit. Their
 * team memberships can't change meanwhile, because the caller holds the team row (`project.create`) or the project's
 * row (`project_member.add`), and `team_member.remove` takes both before it deletes.
 */
export async function assertTeamMembers(
  { tx, actor, permissions }: MutationContext,
  teamId: string,
  userIds: readonly string[],
): Promise<void> {
  if (userIds.length === 0) return;
  const current = await permissions.lockCurrentMembers(tx, actor.workspaceId, userIds);
  const inTeam = await tx
    .select({ userId: teamMember.userId })
    .from(teamMember)
    .where(and(eq(teamMember.teamId, teamId), isAnyUuid(teamMember.userId, current)));
  if (inTeam.length !== userIds.length) {
    throw new MutationRejection('membership_invalid', 'Only members of the team can be added to the project');
  }
}

/**
 * The member list of a project that is or goes private: the people picked, and the actor when they are not an owner.
 * Anyone else sees a private project only as its member, so an admin would shut themself out. They must be in its team.
 */
async function privateMemberIds(
  { tx, actor, permissions }: MutationContext,
  teamId: string,
  picked: readonly string[],
): Promise<string[]> {
  const { role } = await permissions.assertMember(tx, actor);
  if (role === 'owner') return [...new Set(picked)].sort();
  const [own] = await tx
    .select({ id: teamMember.id })
    .from(teamMember)
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, actor.userId)));
  if (!own) {
    throw new MutationRejection('membership_invalid', 'Join the team first, or you would not see the private project');
  }
  return [...new Set([...picked, actor.userId])].sort();
}

/**
 * `project.create`. Checks: the team visible (step 3), the actor an owner or admin (step 4), then `id_conflict`,
 * `membership_invalid` for someone in `member_ids` who isn't in the team, `prefix_taken`. A private project starts
 * with the members given, possibly none: then only the owners see it. Owners need no membership (D20) and don't become
 * members unless listed; an admin who creates one is added (`privateMemberIds`).
 *
 * Lock order: the team row (so `team_member.remove` can't take a listed person out of the team meanwhile, nor miss the
 * new project), the members' workspace memberships, then the change writer's counter.
 */
export const projectCreate: MutationHandler<'project.create'> = async (args, context) => {
  const { tx, actor } = context;
  const { id, team_id, name, prefix, access } = args;
  await lockVisibleTeam(context, team_id);
  const [taken] = await tx.select({ id: project.id }).from(project).where(eq(project.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  const memberIds = args.access === 'private' ? await privateMemberIds(context, team_id, args.member_ids ?? []) : [];
  await assertTeamMembers(context, team_id, memberIds);

  await insertProject(context, { id, workspaceId: actor.workspaceId, teamId: team_id, name, prefix, access });
  const members =
    memberIds.length === 0
      ? []
      : await tx
          .insert(projectMember)
          .values(memberIds.map((userId) => ({ projectId: id, userId })))
          .returning({ id: projectMember.id });

  await changes.upsert(tx, 'project', id);
  if (members.length > 0) {
    await changes.upsert(
      tx,
      'project_member',
      members.map((row) => row.id),
    );
  }
  return {};
};

/**
 * `project.rename`. Checks: the project visible (step 3), the actor an owner or admin (step 4). The Triage project too (D21);
 * the prefix stays (D15). The same name is a no-op.
 */
export const projectRename: MutationHandler<'project.rename'> = async (
  { project_id, name },
  { tx, actor, permissions },
) => {
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, project_id), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  const current = await permissions.assertCanSeeProject(tx, actor, project_id);
  await permissions.assertAdmin(tx, actor);
  if (current.name === name) return {};

  await tx.update(project).set({ name }).where(eq(project.id, project_id));
  await changes.upsert(tx, 'project', project_id);
  return {};
};

/** What `project.set_access` asks for: the argument of the mutation and of its dry run, without the project. */
export type AccessChangeRequest =
  | { readonly access: 'public' }
  | { readonly access: 'private'; readonly member_ids: readonly string[] };

/** What `changeAccess` did to the rows, for the caller's change writer calls. Writes no change itself. */
export interface AccessChange {
  /** False when the project already had this access: nothing was written. */
  readonly changed: boolean;
  /** The members written when the project went private. */
  readonly addedMemberIds: readonly string[];
  /** The members deleted when it went public. */
  readonly removedMembers: readonly ProjectMember[];
  /** The people who saw the project before and don't now, in id order (D20: not on the "who stays" list). */
  readonly lostAccessUserIds: readonly string[];
}

/**
 * The rows of `project.set_access`, shared with its dry run so the impact the dialog shows is what the mutation does.
 * Checks: the project visible (step 3), the actor an owner or admin (step 4), then `triage_project` (D21: the Triage project is
 * always public, whatever is asked) and, going private, `membership_invalid` for someone in `member_ids` who isn't in
 * the team (D2). Asking for the access the project has is a no-op: a private project's members change with
 * `project_member.add` and `remove`.
 *
 * Going private writes the members who stay (`privateMemberIds`; owners need no membership, D20); going public deletes every member row
 * (D20: a public project has no list). Nothing else changes: the caller unassigns (D9) and writes the changes.
 *
 * Lock order: the project row, as every change that reduces access (README, "Concurrency"): a move into the project
 * and a removal from the team can't run meanwhile, so the people who see it before and after are the ones this
 * change decides. Then the listed people's workspace memberships, `for share`. It takes no team row.
 */
export async function changeAccess(
  context: MutationContext,
  projectId: string,
  request: AccessChangeRequest,
): Promise<AccessChange> {
  const { tx, actor, permissions } = context;
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  const current = await permissions.assertCanSeeProject(tx, actor, projectId);
  await permissions.assertAdmin(tx, actor);
  const [owningTeam] = await tx
    .select({ defaultProjectId: team.defaultProjectId })
    .from(team)
    .where(eq(team.id, current.teamId));
  if (owningTeam?.defaultProjectId === projectId) {
    throw new MutationRejection('triage_project', 'The Triage project is always public');
  }
  const unchanged = { changed: false, addedMemberIds: [], removedMembers: [], lostAccessUserIds: [] } as const;
  if (current.access === request.access) return unchanged;

  const memberIds =
    request.access === 'private' ? await privateMemberIds(context, current.teamId, request.member_ids) : [];
  await assertTeamMembers(context, current.teamId, memberIds);

  const before = await permissions.projectViewerIds(tx, projectId);
  await tx.update(project).set({ access: request.access }).where(eq(project.id, projectId));
  const removedMembers =
    request.access === 'public'
      ? await tx.delete(projectMember).where(eq(projectMember.projectId, projectId)).returning()
      : [];
  const added =
    memberIds.length === 0
      ? []
      : await tx
          .insert(projectMember)
          .values(memberIds.map((userId) => ({ projectId, userId })))
          .onConflictDoNothing({ target: [projectMember.projectId, projectMember.userId] })
          .returning({ id: projectMember.id });
  const after = new Set(await permissions.projectViewerIds(tx, projectId));
  return {
    changed: true,
    addedMemberIds: added.map((row) => row.id),
    removedMembers,
    lostAccessUserIds: before.filter((userId) => !after.has(userId)),
  };
}

/**
 * `project.set_access` (F5, D2, D9, D20, D21): who sees the project, and so who loses it. Making it private keeps the
 * people on the list and the owners; everyone else is unassigned from its issues, one Activity entry each (D9), and
 * their next pull purges the project. Making it public takes the member list away and gives the whole team access: the
 * next pull of each bootstraps it. Making it private also revokes the pending invitations for the project.
 *
 * See `changeAccess` for the checks and the lock order. Going private takes the workspace's invitation lock
 * (`invitation-access.ts`) before them; after them come the issues to unassign in id order, then the change writer's
 * counter.
 */
export const projectSetAccess: MutationHandler<'project.set_access'> = async (args, context) => {
  const { tx, actor } = context;
  const request: AccessChangeRequest =
    args.access === 'private' ? { access: 'private', member_ids: args.member_ids } : { access: 'public' };
  // Before any row lock (`invitation-access.ts`).
  if (request.access === 'private') await lockForInvitationRevocation(tx, actor.workspaceId);
  const done = await changeAccess(context, args.project_id, request);
  if (!done.changed) return {};
  if (request.access === 'private') {
    await revokeInvitations(tx, actor.workspaceId, eq(invitation.projectId, args.project_id));
  }
  // The project's change below carries a lead that is taken off.
  await clearLostLeads(tx, eq(project.id, args.project_id));
  const lost = await unassignLostAccess(tx, actor.userId, eq(issue.projectId, args.project_id));

  await changes.upsert(tx, 'project', args.project_id);
  if (done.addedMemberIds.length > 0) await changes.upsert(tx, 'project_member', done.addedMemberIds);
  if (done.removedMembers.length > 0) await changes.delete(tx, 'project_member', [...done.removedMembers]);
  await writeLostAccessChanges(tx, lost);
  return {};
};

/**
 * `project.archive` (F20, Should): the project leaves the navigation and takes no more issue or comment mutations
 * (`archived`, step 5 of the order of checks). Its issues stay as they are, and visible: archiving only stops writes
 * (data-model.md, "Visibility views"), so My issues, search and the direct address keep working. Nothing here touches
 * an issue, a member or an assignee.
 *
 * Checks: the project visible (step 3), the actor an owner or admin (step 4), then `triage_project` (D21: quick create falls
 * back to it). Archiving an archived project is a no-op: it keeps its first `archived_at` and writes no change. `project.unarchive`
 * brings it back.
 *
 * Lock order: the project row (`for update`), which waits for every change that passed `assertProjectNotArchived`
 * (`key share`) and for a move into the project, so those commit before the archive and the next one sees `archived`;
 * then the change writer's counter.
 */
export const projectArchive: MutationHandler<'project.archive'> = async (
  { project_id },
  { tx, actor, permissions },
) => {
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, project_id), eq(project.workspaceId, actor.workspaceId)))
    .for('update');
  const current = await permissions.assertCanSeeProject(tx, actor, project_id);
  await permissions.assertAdmin(tx, actor);
  const [owningTeam] = await tx
    .select({ defaultProjectId: team.defaultProjectId })
    .from(team)
    .where(eq(team.id, current.teamId));
  if (owningTeam?.defaultProjectId === project_id) {
    throw new MutationRejection('triage_project', 'The Triage project can’t be archived');
  }
  if (current.archivedAt) return {};

  await tx.update(project).set({ archivedAt: sql`now()` }).where(eq(project.id, project_id));
  await changes.upsert(tx, 'project', project_id);
  return {};
};

/**
 * `project.unarchive`. The checks of `project.archive`: the project visible (step 3), the actor an owner or admin (step 4). Its
 * issues, comments, milestones and updates can be changed again. A project that is not archived is a no-op.
 */
export const projectUnarchive: MutationHandler<'project.unarchive'> = async ({ project_id }, context) => {
  const { tx, actor } = context;
  const current = await lockVisibleProject(context, project_id);
  await context.permissions.assertAdmin(tx, actor);
  if (!current.archivedAt) return {};

  await tx.update(project).set({ archivedAt: null }).where(eq(project.id, project_id));
  await changes.upsert(tx, 'project', project_id);
  return {};
};
