'use client';

import { IconLayoutSidebar, IconMenu2 } from '@tabler/icons-react';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import type { SidebarMode } from '../lib/sidebar-state';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem } from './menu';
import { useSidebar } from './sidebar-provider';

const modes: readonly (Pick<MenuItem, 'label' | 'shortcut'> & { id: SidebarMode })[] = [
  { id: 'expanded', label: 'Always shown' },
  { id: 'rail', label: 'Icons only' },
  { id: 'hidden', label: 'Hidden', shortcut: 'toggle-sidebar' },
];

/**
 * The sidebar button at the start of the header card (layout.md): `icon/sidebar` from 768 px, `icon/menu` in the
 * 48 px phone header (a 44 px target). From 1024 px it is a menu of the three ways to have the docked sidebar; below it
 * opens the overlay or the drawer.
 *
 * One button per form, shown by breakpoint in CSS, so the server renders the right one and nothing changes on hydration.
 * Renders nothing outside `SidebarProvider`.
 */
export function SidebarToggle() {
  const sidebar = useSidebar();
  const { aria } = useShortcutHint('toggle-sidebar');
  if (!sidebar) return null;
  const { mode, setMode, drawerOpen, setDrawerOpen } = sidebar;

  return (
    <>
      <DropdownMenu
        label="Sidebar"
        items={modes.map((option) => ({
          ...option,
          checked: option.id === mode,
          exclusive: true,
          onSelect: () => setMode(option.id),
        }))}
        trigger={<IconButton icon={IconLayoutSidebar} label="Sidebar" className="max-lg:hidden" />}
      />
      <IconButton
        icon={IconLayoutSidebar}
        label="Toggle sidebar"
        shortcut="toggle-sidebar"
        aria-keyshortcuts={aria}
        aria-expanded={drawerOpen}
        aria-haspopup="dialog"
        onClick={() => setDrawerOpen(!drawerOpen)}
        className="max-md:hidden lg:hidden"
      />
      <IconButton
        icon={IconMenu2}
        label="Menu"
        aria-expanded={drawerOpen}
        aria-haspopup="dialog"
        onClick={() => setDrawerOpen(!drawerOpen)}
        className="max-md:size-11 md:hidden"
      />
    </>
  );
}
