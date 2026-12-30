'use client';

import { FAVORITE_LIMIT, type FavoriteKind } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { Query, useQuery, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';
import { type FavoriteEntry, selectFavorites } from './select';

/** The person's favorites that they can see, in their order. */
export function useFavorites(workspace: string): FavoriteEntry[] {
  const userId = useSyncIdentity()?.userId ?? '';
  return useQuery(`favorites:${userId}:${workspace}`, (query) => selectFavorites(query, userId, workspace));
}

/** Whether the target is one of the person's favorites. */
export function useIsFavorite(kind: FavoriteKind, targetId: string): boolean {
  const userId = useSyncIdentity()?.userId;
  return useQuery(`is-favorite:${userId}:${kind}:${targetId}`, (query) =>
    query.rows('favorite').some((row) => row.user_id === userId && row.kind === kind && row.target_id === targetId),
  );
}

export type FavoriteActions = {
  /** As every change: the copy is confirmed and sync runs. Offline the change queues. */
  canEdit: boolean;
  add: (kind: FavoriteKind, targetId: string) => void;
  remove: (kind: FavoriteKind, targetId: string) => void;
  move: (kind: FavoriteKind, targetId: string, beforeTargetId: string | null) => void;
};

export function useFavoriteActions(): FavoriteActions {
  const { canEdit, mutate } = useIssueMutation();
  const userId = useSyncIdentity()?.userId;
  const store = useStore();
  const add = useCallback(
    (kind: FavoriteKind, targetId: string) => {
      if (!canEdit) return;
      // Every row counts, also those of targets out of sight: the server counts them too.
      const mine = new Query(store).rows('favorite').filter((row) => row.user_id === userId);
      if (mine.length >= FAVORITE_LIMIT) return toast(`You can have at most ${FAVORITE_LIMIT} favorites.`);
      void mutate('favorite.add', { kind, target_id: targetId }, 'Added to favorites');
    },
    [canEdit, mutate, store, userId],
  );
  const remove = useCallback(
    (kind: FavoriteKind, targetId: string) => {
      if (canEdit) void mutate('favorite.remove', { kind, target_id: targetId }, 'Removed from favorites');
    },
    [canEdit, mutate],
  );
  const move = useCallback(
    (kind: FavoriteKind, targetId: string, beforeTargetId: string | null) => {
      if (!canEdit) return;
      void mutate('favorite.move', { kind, target_id: targetId, before_target_id: beforeTargetId }, 'Favorite moved');
    },
    [canEdit, mutate],
  );
  return useMemo(() => ({ canEdit, add, remove, move }), [canEdit, add, remove, move]);
}
