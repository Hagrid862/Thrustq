import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { project, team } from '../../database/schema.js';
import { type MutationContext, MutationRejection } from '../mutation.js';

/**
 * Step 5 of the order of checks: issue and comment mutations in an archived project are `archived`. The project is
 * locked `key share`, so an archive (`for update`) waits until the change commits. It goes with every other lock of
 * the row.
 */
export async function assertProjectNotArchived(tx: Transaction, projectId: string): Promise<void> {
  const [row] = await tx
    .select({ archivedAt: project.archivedAt })
    .from(project)
    .where(eq(project.id, projectId))
    .for('key share');
  if (!row) throw new Error(`Project ${projectId} does not exist`);
  if (row.archivedAt) throw new MutationRejection('archived', 'The project is archived');
}

/**
 * The start of a change to a project's overview, milestones or updates: the project row locked `no key update` (so a
 * change that takes access away, or an archive, can't run meanwhile), then the project visible (step 3). The caller
 * checks the role (step 4) and then `assertProjectNotArchived` (step 5).
 */
export async function lockVisibleProject({ tx, actor, permissions }: MutationContext, projectId: string) {
  // Locks only a row of this workspace; whether the person may see it is checked after.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  return permissions.assertCanSeeProject(tx, actor, projectId);
}

/**
 * `assignee_no_access` (D9) unless the person, an assignee or a project's lead, is a current member of the workspace who
 * can see the project. Their membership is locked until the commit, so removing them from the workspace waits and then
 * takes the assignment or the lead back.
 */
export async function assertPersonCanSee(
  { tx, actor, permissions }: MutationContext,
  userId: string,
  projectId: string,
  message: string,
) {
  const [member] = await permissions.lockCurrentMembers(tx, actor.workspaceId, [userId]);
  const sees =
    member !== undefined &&
    (await permissions.canSeeProject(tx, { userId, workspaceId: actor.workspaceId }, projectId));
  if (!sees) throw new MutationRejection('assignee_no_access', message);
}

/**
 * Locks the team row (`no key update`: rows that point at it don't wait) and checks visibility, then the role. Every
 * mutation that changes a team's members or adds a project to it takes this lock, so they run one at a time.
 */
export async function lockVisibleTeam({ tx, actor, permissions }: MutationContext, teamId: string) {
  await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.id, teamId), eq(team.workspaceId, actor.workspaceId)))
    .for('no key update');
  const current = await permissions.assertCanSeeTeam(tx, actor, teamId);
  await permissions.assertAdmin(tx, actor);
  return current;
}
