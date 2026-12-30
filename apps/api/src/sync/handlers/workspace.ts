import { WORKSPACE_DELETION_GRACE_DAYS } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { workspace } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';

/**
 * `workspace.rename` (owners and admins, online). The workspace is the push's; the person's membership is already checked,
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
  await permissions.assertAdmin(tx, actor);
  if (!current) throw new Error(`Workspace ${actor.workspaceId} does not exist`);
  if (current.name === name) return {};

  await tx.update(workspace).set({ name }).where(eq(workspace.id, actor.workspaceId));
  await changes.upsert(tx, 'workspace', actor.workspaceId);
  return {};
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** The workspace row, locked `no key update` as `workspace.rename` locks it: the purge (`for update`) waits for this. */
async function lockWorkspace(tx: Transaction, workspaceId: string) {
  const [current] = await tx
    .select({ name: workspace.name, deleteAfter: workspace.deleteAfter })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .for('no key update');
  return current;
}

/**
 * `workspace.delete` (owners only, online, #700). Schedules the deletion: nothing is removed now, the workspace works
 * as before, and every member sees the date. The cleanup job removes it after that date. The typed name must be the
 * workspace's. Scheduled already is a no-op: the date does not move.
 *
 * Lock order: as `workspace.rename`.
 */
export const workspaceDelete: MutationHandler<'workspace.delete'> = async (
  { name },
  { tx, actor, permissions, now },
) => {
  const current = await lockWorkspace(tx, actor.workspaceId);
  await permissions.assertOwner(tx, actor);
  if (!current) throw new Error(`Workspace ${actor.workspaceId} does not exist`);
  if (name.trim() !== current.name) {
    throw new MutationRejection('validation_failed', 'The name does not match the workspace’s', {
      issues: [{ path: ['name'], message: 'Type the workspace’s name' }],
    });
  }
  if (current.deleteAfter) return {};

  const deleteAfter = new Date(now.getTime() + WORKSPACE_DELETION_GRACE_DAYS * DAY_MS);
  await tx.update(workspace).set({ deleteAfter }).where(eq(workspace.id, actor.workspaceId));
  await changes.upsert(tx, 'workspace', actor.workspaceId);
  return {};
};

/** `workspace.restore` (owners only, online, #700). Takes the date away; nothing scheduled is a no-op. */
export const workspaceRestore: MutationHandler<'workspace.restore'> = async (_args, { tx, actor, permissions }) => {
  const current = await lockWorkspace(tx, actor.workspaceId);
  await permissions.assertOwner(tx, actor);
  if (!current) throw new Error(`Workspace ${actor.workspaceId} does not exist`);
  if (!current.deleteAfter) return {};

  await tx.update(workspace).set({ deleteAfter: null }).where(eq(workspace.id, actor.workspaceId));
  await changes.upsert(tx, 'workspace', actor.workspaceId);
  return {};
};
