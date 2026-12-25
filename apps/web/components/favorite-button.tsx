'use client';

import { IconStar, IconStarFilled } from '@tabler/icons-react';
import type { FavoriteKind } from '@thrustq/shared';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { useFavoriteActions, useIsFavorite } from '../lib/favorite/use-favorites';
import { useConnectionGuard } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';

/**
 * The star in the header of an issue, project, saved view, cycle, document or initiative page (#699): adds the page to the person's
 * favorites or takes it out. It also lists that as a command of the command menu while the page is open. While changes
 * can't be made the button stays, disabled with the reason, so the header does not move. Phones have the command only:
 * their header has no room for the button next to the title.
 */
export function FavoriteButton({ kind, targetId }: { kind: FavoriteKind; targetId: string }) {
  const favorite = useIsFavorite(kind, targetId);
  const { canEdit, add, remove } = useFavoriteActions();
  const { unavailable } = useConnectionGuard();
  const label = favorite ? 'Remove from favorites' : 'Add to favorites';

  const source = useMemo<CommandSource | null>(() => {
    if (!canEdit) return null;
    return {
      id: `favorite:${kind}`,
      commands: [
        {
          id: `favorite:${kind}:toggle`,
          title: label,
          group: 'actions',
          icon: favorite ? IconStarFilled : IconStar,
          keywords: ['star', 'pin'],
          run: (menu) => {
            menu.close();
            (favorite ? remove : add)(kind, targetId);
          },
        },
      ],
    };
  }, [canEdit, favorite, label, kind, targetId, add, remove]);
  useRegisterCommands(source);

  return (
    <IconButton
      icon={favorite ? IconStarFilled : IconStar}
      label={label}
      size="small"
      className="max-md:hidden"
      aria-disabled={canEdit ? undefined : true}
      tooltip={canEdit ? undefined : unavailable}
      onClick={() => (favorite ? remove : add)(kind, targetId)}
    />
  );
}
