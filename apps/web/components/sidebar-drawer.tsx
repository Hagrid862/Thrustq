'use client';

import { Dialog } from '@base-ui/react/dialog';
import { Sidebar as LurtSidebar } from '@lurtia/lurt';
import type { MouseEvent, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { overlaySurface, scrimClass } from './overlay';
import { currentItem } from './sidebar-item';
import { SidebarLandmark } from './sidebar-landmark';
import { sidebarDrawerAttribute, useSidebar } from './sidebar-provider';

type Props = {
  /** The `Sidebar`, the same element the dock shows. */
  children: ReactNode;
};

/**
 * The sidebar below 1024 px, opened by the header's sidebar button (menu button on phones) or `⌘\`
 * (layout.md, "Breakpoints (web)"):
 *
 * - 768–1023 px: the overlay sidebar, level 3, 8 px from the window edges. No scrim; a click outside closes it
 *   (prototypes.md, Navigation, open point 1).
 * - Below 768 px: the drawer, 85 % wide and at most 320, floating 8 px from the edges, on the scrim.
 *
 * Both are a modal dialog: focus moves in and is trapped, `Esc` or a click outside closes it, and focus returns
 * to the button that opened it. Following a link in it closes it too. Slides in from the left (Lurt's `motion-from-left`).
 * Built on Base UI `Dialog`. The sidebar in it is always the full one.
 */
export function SidebarDrawer({ children }: Props) {
  const sidebar = useSidebar();
  if (!sidebar) throw new Error('SidebarDrawer renders inside SidebarProvider.');
  const { drawerOpen, setDrawerOpen } = sidebar;

  const closeOnLink = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) setDrawerOpen(false);
  };

  return (
    <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className={cx(scrimClass, 'md:bg-transparent lg:hidden')} />
        <Dialog.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          aria-label="Sidebar"
          {...{ [sidebarDrawerAttribute]: '' }}
          onClick={closeOnLink}
          className={cx(
            overlaySurface,
            'fixed top-2 bottom-2 left-2 z-modal flex w-[85%] max-w-80 motion-drawer-left overflow-hidden outline-hidden md:w-sidebar md:max-w-none lg:hidden',
          )}
        >
          <LurtSidebar
            // The landmark is the `nav` in it.
            role="none"
            variant="docked"
            density="compact"
            mode="expanded"
            value={currentItem}
            className="flex-1 px-3 py-3 [--sidebar-width:100%]"
          >
            <SidebarLandmark>{children}</SidebarLandmark>
          </LurtSidebar>
          {/* For touch screen readers, which have no `Esc` (Base UI's advice for modal dialogs). */}
          <Dialog.Close className="sr-only">Close sidebar</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
