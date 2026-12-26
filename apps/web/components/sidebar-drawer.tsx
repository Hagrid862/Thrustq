'use client';

import { Dialog } from '@base-ui/react/dialog';
import { type MouseEvent, type ReactNode, useRef } from 'react';
import { cx } from '../lib/cx';
import { keepInView } from '../lib/use-more-below';
import { levelThree } from './overlay';
import { sidebarOnOverlay } from './sidebar-item';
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
 * - Below 768 px: the drawer, 85 % wide and at most 320, floating 8 px from the edges with `radius/12`, on the scrim.
 *
 * Both are a modal dialog: focus moves in and is trapped, `Esc` or a click outside closes it, and focus returns
 * to the button that opened it. Following a link in it closes it too. Slides in from the left in 200 ms with the
 * sidebar easing; reduced motion fades only (globals.css). Built on Base UI `Dialog`.
 */
export function SidebarDrawer({ children }: Props) {
  const sidebar = useSidebar();
  if (!sidebar) throw new Error('SidebarDrawer renders inside SidebarProvider.');
  const { drawerOpen, setDrawerOpen } = sidebar;
  const popup = useRef<HTMLDivElement>(null);

  // The focus that moves in on opening lands on the first row and scrolls the list back to the top.
  const showCurrent = (open: boolean) => {
    const box = popup.current?.querySelector('nav');
    const row = box?.querySelector('[aria-current="page"]');
    if (open && box && row) keepInView(box, row);
  };

  const closeOnLink = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) setDrawerOpen(false);
  };

  return (
    <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen} onOpenChangeComplete={showCurrent}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-overlay-scrim transition-opacity duration-(--motion-sidebar) ease-(--motion-scrim-easing) data-ending-style:opacity-0 data-starting-style:opacity-0 md:bg-transparent lg:hidden" />
        <Dialog.Popup
          ref={popup}
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          aria-label="Sidebar"
          {...{ [sidebarDrawerAttribute]: '' }}
          onClick={closeOnLink}
          className={cx(
            levelThree,
            sidebarOnOverlay,
            'fixed top-8 bottom-8 left-8 z-50 flex w-[85%] max-w-320 overflow-hidden rounded-12 pb-8 md:w-sidebar md:max-w-none lg:hidden',
            'transition-[translate,opacity] duration-(--motion-sidebar) ease-(--motion-sidebar-easing)',
            'data-ending-style:-translate-x-full data-ending-style:opacity-0 data-starting-style:-translate-x-full data-starting-style:opacity-0',
          )}
        >
          {children}
          {/* For touch screen readers, which have no `Esc` (Base UI's advice for modal dialogs). */}
          <Dialog.Close className="sr-only">Close sidebar</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
