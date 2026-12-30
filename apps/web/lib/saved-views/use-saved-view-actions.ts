'use client';

import {
  type DisplayOptions,
  type MutationArgs,
  type SavedViewLayout,
  type SyncRow,
  sameDisplayOptions,
} from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import type { IssueFilters } from '../filters/model';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { uuid7 } from '../local-db/uuid7';
import { toast } from '../toast';
import {
  copyName,
  filterFieldsOf,
  fromStoredFilters,
  type SavedViewTarget,
  targetOf,
  toStoredFilters,
  viewFiltersMessage,
} from './model';

/** What a view is made of: the name, what it is a view of, the filters and the layout on screen now. */
export type NewSavedView = {
  name: string;
  target: SavedViewTarget;
  filters: IssueFilters;
  layout: SavedViewLayout;
  /** The display options on screen (#694). Left out, or the default ones, the view stores none. */
  display?: DisplayOptions;
  /** The team to share it with at once (P5). Left out, it is personal. */
  shareWith?: string;
};

export type SavedViewActions = {
  /** Whether the person can save now: the local copy is confirmed and sync hasn't stopped. Offline counts (F19). */
  canEdit: boolean;
  /** Makes a view. Returns its id, or `null` when nothing was sent. The view is in the local copy at once, offline too. */
  create: (view: NewSavedView) => Promise<string | null>;
  /** Replaces a view's filters and layout with the ones on screen: "Update view". Never called by itself. */
  update: (viewId: string, change: { filters: IssueFilters; layout: SavedViewLayout }) => Promise<boolean>;
  /** Stores a view's display options (#694), creator only: part of "Update view". The default ones are stored as none. */
  setDisplay: (viewId: string, display: DisplayOptions) => Promise<boolean>;
  /** Renames a view, creator only. */
  rename: (viewId: string, name: string) => Promise<boolean>;
  /** Makes a personal copy of a view as it is stored. Returns its id, or `null` when nothing was sent. */
  duplicate: (view: SyncRow<'saved_view'>) => Promise<string | null>;
  /** Deletes a view. */
  remove: (viewId: string) => Promise<boolean>;
  /** Shares a view with its team (`teamId`), or makes it personal again (`null`), creator only (P5, #444). */
  setSharing: (viewId: string, teamId: string | null) => Promise<boolean>;
};

/** Says why the filters are too big for a view, if they are; then nothing is sent. */
function refused(filters: IssueFilters): boolean {
  const message = viewFiltersMessage(filters);
  if (message) toast(message);
  return message !== undefined;
}

/**
 * The saved view mutations (#128, #444) for the UI (F19). All are offline mutations: the change is in the local copy
 * before the call returns and syncs when it can. A refusal later is rolled back with a toast by the engine.
 */
export function useSavedViewActions(): SavedViewActions {
  const { canEdit, mutate } = useIssueMutation();

  const create = useCallback(
    async ({ name, target, filters, layout, display, shareWith }: NewSavedView) => {
      if (refused(filters)) return null;
      const id = uuid7();
      const base = { id, name: name.trim(), filters: toStoredFilters(filters), layout };
      const args: MutationArgs<'saved_view.create'> =
        target.scope === 'project'
          ? { ...base, scope: 'project', project_id: target.projectId }
          : target.scope === 'team'
            ? { ...base, scope: 'team', team_id: target.teamId }
            : { ...base, scope: 'my_issues' };
      if (!(await mutate('saved_view.create', args))) return null;
      // Its own mutation: a server from before display options refuses just this one, not the view (sync-protocol.md).
      if (display && !sameDisplayOptions(display, null)) {
        await mutate('saved_view.set_display', { saved_view_id: id, display });
      }
      if (shareWith) await mutate('saved_view.set_sharing', { saved_view_id: id, team_id: shareWith });
      return id;
    },
    [mutate],
  );

  const rename = useCallback(
    async (viewId: string, name: string) =>
      (await mutate('saved_view.update', { saved_view_id: viewId, name: name.trim() })) !== null,
    [mutate],
  );

  const duplicate = useCallback(
    async (view: SyncRow<'saved_view'>) => {
      const target = targetOf(view);
      if (!target) return null;
      return create({
        name: copyName(view.name),
        target,
        filters: fromStoredFilters(view.filters, filterFieldsOf(view.scope)),
        layout: view.layout,
        display: view.display ?? undefined,
      });
    },
    [create],
  );

  const setDisplay = useCallback(
    async (viewId: string, display: DisplayOptions) =>
      (await mutate('saved_view.set_display', {
        saved_view_id: viewId,
        display: sameDisplayOptions(display, null) ? null : display,
      })) !== null,
    [mutate],
  );

  const update = useCallback(
    async (viewId: string, { filters, layout }: { filters: IssueFilters; layout: SavedViewLayout }) =>
      !refused(filters) &&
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
    () => ({ canEdit, create, rename, duplicate, update, setDisplay, remove, setSharing }),
    [canEdit, create, rename, duplicate, update, setDisplay, remove, setSharing],
  );
}
