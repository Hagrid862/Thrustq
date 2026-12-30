'use client';

import {
  IconCopy,
  IconLink,
  IconPencil,
  IconStar,
  IconStarOff,
  IconTrash,
  IconUsers,
  IconUsersMinus,
} from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import type { RefObject } from 'react';
import { useFavoriteActions, useIsFavorite } from '../lib/favorite/use-favorites';
import { copyWithToast } from '../lib/issue/copy';
import { routes } from '../lib/routes';
import { openViewDialog } from '../lib/saved-views/dialogs';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import { useShareTeam } from '../lib/saved-views/use-view-sharing';
import type { MenuItem } from './menu';

export type ViewMenuItems = {
  /** Rename (creator), Duplicate, Copy link. */
  edit: MenuItem[];
  /** "Add to favorites" pins the view above the others. Empty while changes can't be made. */
  favorite: MenuItem[];
  /** Share with team or Stop sharing: the creator's, where there is a team. */
  sharing: MenuItem[];
  /** Delete view: the creator's. */
  danger: MenuItem[];
};

/**
 * What can be done with a saved view (F19, P5), for its row in the sidebar, the "⋯" menu of its page and the command
 * menu. Its creator renames, shares and deletes it; a person it is shared with can copy it, its link, and pin it.
 */
export function useViewMenuItems(
  workspace: string,
  view: SyncRow<'saved_view'>,
  userId: string,
  /** The button the menu opened from: where focus goes when a dialog closes. */
  trigger?: RefObject<HTMLElement | null>,
): ViewMenuItems {
  const router = useRouter();
  const actions = useSavedViewActions();
  const shareable = useShareTeam(view, userId);
  const favorite = useIsFavorite('view', view.id);
  const favorites = useFavoriteActions();
  const creator = view.user_id === userId;
  const ask = (kind: 'rename' | 'delete' | 'share' | 'unshare') =>
    openViewDialog({ kind, view }, trigger?.current ?? null);

  const edit: MenuItem[] = [
    ...(creator ? [{ id: 'rename', label: 'Rename view', icon: IconPencil, onSelect: () => ask('rename') }] : []),
    {
      id: 'duplicate',
      label: 'Duplicate view',
      icon: IconCopy,
      onSelect: () =>
        void actions.duplicate(view).then((id) => {
          if (id) router.push(routes.view(workspace, id));
        }),
    },
    {
      id: 'link',
      label: 'Copy link',
      icon: IconLink,
      onSelect: () => void copyWithToast(`${window.location.origin}${routes.view(workspace, view.id)}`, 'Link copied'),
    },
  ];

  const pin: MenuItem[] = favorites.canEdit
    ? [
        {
          id: 'favorite',
          label: favorite ? 'Remove from favorites' : 'Add to favorites',
          icon: favorite ? IconStarOff : IconStar,
          onSelect: () => (favorite ? favorites.remove : favorites.add)('view', view.id),
        },
      ]
    : [];

  const sharing: MenuItem[] = !creator
    ? []
    : view.shared_with_team_id !== null
      ? [{ id: 'stop-sharing', label: 'Stop sharing', icon: IconUsersMinus, onSelect: () => ask('unshare') }]
      : shareable
        ? [{ id: 'share', label: 'Share with team', icon: IconUsers, onSelect: () => ask('share') }]
        : [];

  const danger: MenuItem[] = creator
    ? [{ id: 'delete', label: 'Delete view', icon: IconTrash, tone: 'danger', onSelect: () => ask('delete') }]
    : [];

  return { edit, favorite: pin, sharing, danger };
}
