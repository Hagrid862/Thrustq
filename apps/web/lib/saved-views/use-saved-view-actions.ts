'use client';

import type { MutationArgs, SavedViewLayout } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import type { IssueFilters } from '../filters/model';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { uuid7 } from '../local-db/uuid7';
import { type SavedViewTarget, toStoredFilters } from './model';

/** What a view is made of: the name, what it is a view of, the filters and the layout on screen now. */
export type NewSavedView = {
  name: string;
  target: SavedViewTarget;
  filters: IssueFilters;
  layout: SavedViewLayout;
};

export type SavedViewActions = {
  /** Whether the person can save now: the local copy is confirmed and sync hasn't stopped. Offline counts (F19). */
  canEdit: boolean;
  /** Makes a view. Returns its id, or `null` when nothing was sent. The view is in the local copy at once, offline too. */
  create: (view: NewSavedView) => Promise<string | null>;
  /** Replaces a view's filters and layout with the ones on screen: "Update view". Never called by itself. */
  update: (viewId: string, change: { filters: IssueFilters; layout: SavedViewLayout }) => Promise<boolean>;
  /** Deletes a view. */
  remove: (viewId: string) => Promise<boolean>;
  /** Shares a view with its team (`teamId`), or makes it personal again (`null`), creator only (P5, #444). */
  setSharing: (viewId: string, teamId: string | null) => Promise<boolean>;
};

/**
 * The saved view mutations (#128, #444) for the UI (F19). All are offline mutations: the change is in the local copy
 * before the call returns and syncs when it can. A refusal later is rolled back with a toast by the engine.
 */
export function useSavedViewActions(): SavedViewActions {
  const { canEdit, mutate } = useIssueMutation();

  const create = useCallback(
    async ({ name, target, filters, layout }: NewSavedView) => {
      const id = uuid7();
      const base = { id, name: name.trim(), filters: toStoredFilters(filters), layout };
      const args: MutationArgs<'saved_view.create'> =
        target.scope === 'project'
          ? { ...base, scope: 'project', project_id: target.projectId }
          : target.scope === 'team'
            ? { ...base, scope: 'team', team_id: target.teamId }
            : { ...base, scope: 'my_issues' };
      return (await mutate('saved_view.create', args)) ? id : null;
    },
    [mutate],
  );

  const update = useCallback(
    async (viewId: string, { filters, layout }: { filters: IssueFilters; layout: SavedViewLayout }) =>
      (await mutate('saved_view.update', {
        saved_view_id: viewId,
        filters: toStoredFilters(filters),
        layout,
      })) !== null,
    [mutate],
  );

  const remove = useCallback(
    async (viewId: string) => (await mutate('saved_view.delete', { saved_view_id: viewId })) !== null,
    [mutate],
  );

  const setSharing = useCallback(
    async (viewId: string, teamId: string | null) =>
      (await mutate('saved_view.set_sharing', { saved_view_id: viewId, team_id: teamId })) !== null,
    [mutate],
  );

  return useMemo(
    () => ({ canEdit, create, update, remove, setSharing }),
    [canEdit, create, update, remove, setSharing],
  );
}
