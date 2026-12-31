'use client';

import { IconDots } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useRef } from 'react';
import { DropdownMenu, type MenuSection } from './menu';
import { SidebarRowAction } from './sidebar-item';
import { useViewMenuItems } from './view-menu-items';

/** The "⋯" of a saved view's row in the sidebar: rename, duplicate, copy the link, pin, share and delete. */
export function ViewRowMenu({
  workspace,
  view,
  userId,
}: {
  workspace: string;
  view: SyncRow<'saved_view'>;
  userId: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const { edit, favorite, sharing, danger } = useViewMenuItems(workspace, view, userId, button);
  const sections: MenuSection[] = [
    { id: 'edit', items: [...edit, ...favorite] },
    { id: 'sharing', items: sharing },
    { id: 'danger', items: danger },
  ].filter((section) => section.items.length > 0);
  return (
    <DropdownMenu
      label={`View ${view.name}`}
      align="end"
      items={sections}
      trigger={<SidebarRowAction ref={button} icon={IconDots} label={`Options of the view ${view.name}`} />}
    />
  );
}
