import { SidebarContent, SidebarLayout } from '@lurtia/lurt';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import type { SidebarMode } from '../lib/sidebar-state';
import { SidebarDock } from './sidebar-dock';
import { SidebarDrawer } from './sidebar-drawer';
import { SidebarProvider } from './sidebar-provider';
import { SkipLink } from './skip-link';

/** The id of the content card, the target of the skip link. */
export const contentId = 'content';

type Props = {
  /** The sidebar, bare on `surface/bg` (`Sidebar`). The dock and the overlay or drawer both show it. */
  sidebar: ReactNode;
  /** The main column: the page's `ShellHeader` and `ShellContent`. */
  children: ReactNode;
  /** The remembered mode and width (`lib/sidebar-state.ts`), read from the cookies by the layout. */
  sidebarMode?: SidebarMode;
  sidebarWidth?: number | null;
  className?: string;
};

/**
 * Shell C (layout.md, "Shell C anatomy" and "Breakpoints (web)"): the bare sidebar on the canvas and the main
 * column with the header card above the content card. The window doesn't scroll, the content card does.
 *
 * - From 1024 px: frame padding 8 on top, right and bottom, none on the left (the sidebar's own 12 px padding
 *   keeps it off the window edge). The sidebar lies under the cards: shown, icons only, or hidden (`SidebarDock`), when
 *   the cards keep 8 px from the window edge. Only the person changes that.
 * - 768–1023 px: no sidebar; cards get 8 px margins on all sides; the sidebar opens as an overlay.
 * - Below 768 px: full bleed, no margins; the sidebar is a drawer (`SidebarDrawer`).
 *
 * The DOM order is the focus order (accessibility.md): skip link, sidebar, header, content.
 */
export function AppShell({ sidebar, children, sidebarMode = 'expanded', sidebarWidth = null, className }: Props) {
  return (
    <SidebarProvider initialMode={sidebarMode} initialWidth={sidebarWidth}>
      {/* Clipped, or a panel sliding in from the right would let focus scroll the page sideways. */}
      <SidebarLayout className={cx('h-dvh overflow-clip md:py-2 md:pr-2 md:max-lg:pl-2', className)}>
        <SkipLink href={`#${contentId}`} />
        <SidebarDock>{sidebar}</SidebarDock>
        <SidebarDrawer>{sidebar}</SidebarDrawer>
        {/* The main column: its cards have the look Lurt's one card has, and it moves over the sidebar that hides. */}
        <SidebarContent
          render={<div />}
          className="m-0 flex flex-col overflow-visible rounded-none bg-transparent shadow-none max-lg:ms-0! md:gap-2 [[data-sidebar][data-mode=hidden]~&]:ms-2"
        >
          {children}
        </SidebarContent>
      </SidebarLayout>
    </SidebarProvider>
  );
}
