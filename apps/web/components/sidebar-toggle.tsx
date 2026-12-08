'use client';

import { IconLayoutSidebar, IconMenu2 } from '@tabler/icons-react';
import { IconButton } from './icon-button';
import { sidebarPanelId, useSidebar } from './sidebar-provider';

/** "Toggle sidebar" in the README shortcut table: `⌘\` (`Ctrl \` on Windows and Linux). */
const shortcut = '⌘\\';
const keyShortcuts = 'Meta+\\ Control+\\';

/**
 * The sidebar button at the start of the header card (layout.md): `icon/sidebar` from 768 px, `icon/menu` in the
 * 48 px phone header (a 44 px target). From 1024 px it collapses and expands the docked sidebar; below it opens
 * the overlay or the drawer.
 *
 * One button per form, shown by breakpoint in CSS, so the server renders the right one with the right
 * `aria-expanded` and nothing changes on hydration. Renders nothing outside `SidebarProvider`.
 */
export function SidebarToggle() {
  const sidebar = useSidebar();
  if (!sidebar) return null;
  const { collapsed, setCollapsed, drawerOpen, setDrawerOpen } = sidebar;

  return (
    <>
      <IconButton
        icon={IconLayoutSidebar}
        label="Toggle sidebar"
        shortcut={shortcut}
        aria-keyshortcuts={keyShortcuts}
        aria-expanded={!collapsed}
        aria-controls={sidebarPanelId}
        onClick={() => setCollapsed(!collapsed)}
        className="max-lg:hidden"
      />
      <IconButton
        icon={IconLayoutSidebar}
        label="Toggle sidebar"
        shortcut={shortcut}
        aria-keyshortcuts={keyShortcuts}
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
        className="max-md:size-44 md:hidden"
      />
    </>
  );
}
