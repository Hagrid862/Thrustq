import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { project, team } from '../../database/schema.js';
import { type MutationContext, MutationRejection } from '../mutation.js';

/** Step 5 of the order of checks: issue and comment mutations in an archived project are `archived`. */
export async function assertProjectNotArchived(tx: Transaction, projectId: string): Promise<void> {
  const [row] = await tx.select({ archivedAt: project.archivedAt }).from(project).where(eq(project.id, projectId));
  if (!row) throw new Error(`Project ${projectId} does not exist`);
  if (row.archivedAt) throw new MutationRejection('archived', 'The project is archived');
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
  await permissions.assertOwner(tx, actor);
  return current;
}
