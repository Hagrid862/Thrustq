'use client';

import { IconStar, IconStarFilled } from '@tabler/icons-react';
import type { FavoriteKind } from '@thrustq/shared';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { useFavoriteActions, useIsFavorite } from '../lib/favorite/use-favorites';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';

/**
 * The star in the header of an issue, project, saved view or cycle page (#699): adds the page to the person's
 * favorites or takes it out. It also lists that as a command of the command menu while the page is open. Nothing while
 * changes can't be made. Below 360 px the button is hidden and the command stays.
 */
export function FavoriteButton({ kind, targetId }: { kind: FavoriteKind; targetId: string }) {
  const favorite = useIsFavorite(kind, targetId);
  const { canEdit, add, remove } = useFavoriteActions();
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

  if (!canEdit) return null;
  return (
    <IconButton
      icon={favorite ? IconStarFilled : IconStar}
      label={label}
      size="small"
      // The narrowest phones have no room for it next to the title; the command menu has the same action.
      className="max-md:size-44 max-[360px]:hidden"
      onClick={() => (favorite ? remove : add)(kind, targetId)}
    />
  );
}
