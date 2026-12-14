import { eq } from 'drizzle-orm';
import { workspace } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';

/**
 * `workspace.rename` (owners only, online). The workspace is the push's; the person's membership is already checked,
 * so the role is the only check (step 4). The slug stays (data-model.md, "Fixed values"). The same name is a no-op.
 *
 * Lock order: the workspace row, then the change writer's counter. `no key update`, so inserts of rows that point at
 * the workspace (their foreign key checks take `key share`) don't wait for a rename.
 */
export const workspaceRename: MutationHandler<'workspace.rename'> = async ({ name }, { tx, actor, permissions }) => {
  const [current] = await tx
    .select({ name: workspace.name })
    .from(workspace)
    .where(eq(workspace.id, actor.workspaceId))
    .for('no key update');
  await permissions.assertOwner(tx, actor);
  if (!current) throw new Error(`Workspace ${actor.workspaceId} does not exist`);
  if (current.name === name) return {};

  await tx.update(workspace).set({ name }).where(eq(workspace.id, actor.workspaceId));
  await changes.upsert(tx, 'workspace', actor.workspaceId);
  return {};
};
