import { eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { project } from '../../database/schema.js';
import { MutationRejection } from '../mutation.js';

/** Step 5 of the order of checks: issue and comment mutations in an archived project are `archived`. */
export async function assertProjectNotArchived(tx: Transaction, projectId: string): Promise<void> {
  const [row] = await tx.select({ archivedAt: project.archivedAt }).from(project).where(eq(project.id, projectId));
  if (!row) throw new Error(`Project ${projectId} does not exist`);
  if (row.archivedAt) throw new MutationRejection('archived', 'The project is archived');
}
