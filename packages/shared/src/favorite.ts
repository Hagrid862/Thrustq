// The favorites of a person (#699): issues, projects, saved views, cycles, documents (#710) and initiatives (#810) they keep at hand, listed
// in the sidebar in their order. The web applies the mutations optimistically, the API validates with these schemas.
import { z } from 'zod';
import { uuidSchema } from './sync/types.js';

export const favoriteKindSchema = z.enum(['issue', 'project', 'view', 'cycle', 'document', 'initiative']);

export type FavoriteKind = z.infer<typeof favoriteKindSchema>;

/** How many favorites a person may have in one workspace: a list to scan, and the bound of a reorder's writes. */
export const FAVORITE_LIMIT = 100;

/** What a favorite points at: the arguments of `favorite.add` and `favorite.remove`. */
export const favoriteTargetSchema = z.strictObject({ kind: favoriteKindSchema, target_id: uuidSchema });

export type FavoriteTarget = z.infer<typeof favoriteTargetSchema>;

/** Arguments of `favorite.move`: put the favorite before the one of `before_target_id`, or last with `null`. */
export const moveFavoriteSchema = z.strictObject({
  ...favoriteTargetSchema.shape,
  before_target_id: uuidSchema.nullable(),
});

export type MoveFavorite = z.infer<typeof moveFavoriteSchema>;

/** The order the sidebar shows: by `position`, two with the same one (added on two devices at once) by id. */
export function compareFavorites(a: { position: number; id: string }, b: { position: number; id: string }): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The favorites in their order after a move, or `null` when there is nothing to move (the favorite is not among them,
 * or it is where it was). A `before_target_id` that is gone puts it last. Both the server and the optimistic mutator
 * number the result from 1.
 */
export function reorderFavorites<F extends { id: string; position: number; target_id: string; kind: FavoriteKind }>(
  favorites: Iterable<F>,
  { kind, target_id, before_target_id }: MoveFavorite,
): F[] | null {
  const ordered = [...favorites].sort(compareFavorites);
  const moved = ordered.find((favorite) => favorite.kind === kind && favorite.target_id === target_id);
  if (!moved || before_target_id === target_id) return null;
  const rest = ordered.filter((favorite) => favorite !== moved);
  const at = rest.findIndex((favorite) => favorite.target_id === before_target_id);
  rest.splice(at < 0 ? rest.length : at, 0, moved);
  return rest.every((favorite, index) => favorite === ordered[index]) ? null : rest;
}
