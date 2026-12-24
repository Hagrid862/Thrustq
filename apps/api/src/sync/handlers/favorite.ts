import { FAVORITE_LIMIT, type FavoriteTarget, reorderFavorites } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import { cycle, favorite, initiative } from '../../database/schema.js';
import { findVisibleDocument } from '../../document/document-rows.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleView } from './saved-view.js';

// The favorites (#699; sync-protocol.md decision 67): a person's own rows in their user scope, so a change reaches that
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
    // An issue in the trash is not found, as one the person can't see is.
    await permissions.assertCanSeeIssue(tx, actor, target_id);
    return;
  }
  if (kind === 'document') {
    if (!(await findVisibleDocument(tx, permissions, actor, target_id))) {
      throw new MutationRejection('not_found', 'Not found');
    }
    return;
  }
  if (kind === 'initiative') {
    // A guest sees none, so for them there is none.
    const guest = (await permissions.assertMember(tx, actor)).role === 'guest';
    const [found] = guest
      ? []
      : await tx
          .select({ id: initiative.id })
          .from(initiative)
          .where(and(eq(initiative.id, target_id), eq(initiative.workspaceId, actor.workspaceId)))
          // Held until the commit, so a delete waits and then takes this favorite along.
          .for('share');
    if (!found) throw new MutationRejection('not_found', 'Not found');
    return;
  }
  const [row] = await tx
    .select({ teamId: cycle.teamId })
    .from(cycle)
    .where(and(eq(cycle.id, target_id), eq(cycle.workspaceId, actor.workspaceId)))
    // As for an initiative: a removal of the cycle waits and then takes this favorite along, or is waited for here.
    .for('key share');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  await permissions.assertCanSeeTeam(tx, actor, row.teamId);
}

/**
 * The person's favorites of this workspace, held until the transaction ends, so two pushes of theirs count and number
 * them one after the other. The lock is on the person, not on the rows: a row lock holds neither an empty list nor a
 * row another push is about to add.
 */
async function lockOwn({ tx, actor }: MutationContext) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`favorite:${actor.userId}:${actor.workspaceId}`}, 0))`,
  );
  return tx
    .select()
    .from(favorite)
    .where(and(eq(favorite.userId, actor.userId), eq(favorite.workspaceId, actor.workspaceId)));
}

/**
 * Deletes everyone's favorites of targets that are deleted: nobody could see or remove them, and they would count
 * toward the limit for good. Returns the rows, for the caller to write their `delete` with the change of the targets
 * (rows first, so a push locks them before the workspace counter, as `favorite.move` does).
 */
export function dropFavoritesOf(tx: Transaction, kind: FavoriteTarget['kind'], targetIds: readonly string[]) {
  return tx
    .delete(favorite)
    .where(and(eq(favorite.kind, kind), isAnyUuid(favorite.targetId, targetIds)))
    .returning();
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
 * whose number changes are written. One that is no favorite (removed on another device) is a no-op.
 */
export const favoriteMove: MutationHandler<'favorite.move'> = async (args, context) => {
  const { tx } = context;
  const mine = await lockOwn(context);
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
