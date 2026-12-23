import { FAVORITE_LIMIT, type FavoriteTarget, reorderFavorites } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { cycle, favorite, issue, project } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleView } from './saved-view.js';

// The favorites (#699; sync-protocol.md decision 62): a person's own rows in their user scope, so a change reaches that
// person's devices only. They write no Activity. The person is the actor, never an argument (the schemas are strict).

/** What the person asks to keep must be something they can see in this workspace: else `not_found`. */
async function assertTargetVisible(context: MutationContext, { kind, target_id }: FavoriteTarget) {
  const { tx, actor, permissions } = context;
  if (kind === 'view') {
    await lockVisibleView(context, target_id);
    return;
  }
  if (kind === 'project') {
    await permissions.assertCanSeeProject(tx, actor, target_id);
    return;
  }
  if (kind === 'issue') {
    const [row] = await tx
      .select({ projectId: issue.projectId })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(and(eq(issue.id, target_id), eq(project.workspaceId, actor.workspaceId)));
    if (!row) throw new MutationRejection('not_found', 'Not found');
    await permissions.assertCanSeeProject(tx, actor, row.projectId);
    return;
  }
  const [row] = await tx
    .select({ teamId: cycle.teamId })
    .from(cycle)
    .where(and(eq(cycle.id, target_id), eq(cycle.workspaceId, actor.workspaceId)));
  if (!row) throw new MutationRejection('not_found', 'Not found');
  await permissions.assertCanSeeTeam(tx, actor, row.teamId);
}

/** The person's favorites of this workspace, row-locked, so two pushes of theirs number them one after the other. */
function lockOwn({ tx, actor }: MutationContext) {
  return tx
    .select()
    .from(favorite)
    .where(and(eq(favorite.userId, actor.userId), eq(favorite.workspaceId, actor.workspaceId)))
    .for('update');
}

/**
 * `favorite.add` (offline). The target must be visible to the person. One that is a favorite already is a no-op that
 * writes no change; past `FAVORITE_LIMIT` it is `validation_failed`.
 */
export const favoriteAdd: MutationHandler<'favorite.add'> = async (args, context) => {
  const { tx, actor } = context;
  await assertTargetVisible(context, args);
  const mine = await lockOwn(context);
  if (mine.some((row) => row.kind === args.kind && row.targetId === args.target_id)) return {};
  if (mine.length >= FAVORITE_LIMIT) {
    throw new MutationRejection('validation_failed', `At most ${FAVORITE_LIMIT} favorites`);
  }
  const [added] = await tx
    .insert(favorite)
    .values({
      userId: actor.userId,
      workspaceId: actor.workspaceId,
      kind: args.kind,
      targetId: args.target_id,
      position: mine.reduce((last, row) => Math.max(last, row.position), 0) + 1,
    })
    .onConflictDoNothing()
    .returning({ id: favorite.id });
  if (added) await changes.upsert(tx, 'favorite', added.id);
  return {};
};

/**
 * `favorite.remove` (offline). The person's own, whether or not they still see its target; one that isn't a favorite is
 * a no-op.
 */
export const favoriteRemove: MutationHandler<'favorite.remove'> = async (args, { tx, actor }) => {
  const removed = await tx
    .delete(favorite)
    .where(
      and(
        eq(favorite.userId, actor.userId),
        eq(favorite.workspaceId, actor.workspaceId),
        eq(favorite.kind, args.kind),
        eq(favorite.targetId, args.target_id),
      ),
    )
    .returning();
  if (removed.length > 0) await changes.delete(tx, 'favorite', removed);
  return {};
};

/**
 * `favorite.move` (offline). Puts a favorite before another one, or last, and numbers the list from 1; only the rows
 * whose number changes are written. `not_found` when it is no favorite (removed on another device).
 */
export const favoriteMove: MutationHandler<'favorite.move'> = async (args, context) => {
  const { tx } = context;
  const mine = await lockOwn(context);
  if (!mine.some((row) => row.kind === args.kind && row.targetId === args.target_id)) {
    throw new MutationRejection('not_found', 'Not found');
  }
  const ordered = reorderFavorites(
    mine.map((row) => ({ id: row.id, kind: row.kind, target_id: row.targetId, position: row.position })),
    args,
  );
  if (!ordered) return {};
  const changed: string[] = [];
  for (const [index, row] of ordered.entries()) {
    if (row.position === index + 1) continue;
    await tx
      .update(favorite)
      .set({ position: index + 1 })
      .where(eq(favorite.id, row.id));
    changed.push(row.id);
  }
  await changes.upsert(tx, 'favorite', changed);
  return {};
};
