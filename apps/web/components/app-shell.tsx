import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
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
  /** The remembered collapse and width (`lib/sidebar-state.ts`), read from the cookies by the layout. */
  sidebarCollapsed?: boolean;
  sidebarWidth?: number | null;
  className?: string;
};

/**
 * Shell C (layout.md, "Shell C anatomy" and "Breakpoints (web)"): the bare sidebar on the canvas and the main
 * column with the header card above the content card. The window doesn't scroll, the content card does.
 *
 * - From 1024 px: frame padding 8 on top, right and bottom, none on the left (the sidebar's own 12 px padding
 *   keeps it off the window edge). The sidebar collapses to the 8 px left margin and peeks (`SidebarDock`).
 * - 768–1023 px: no sidebar; cards get 8 px margins on all sides; the sidebar opens as an overlay.
 * - Below 768 px: full bleed, no margins; the sidebar is a drawer (`SidebarDrawer`).
 *
 * The DOM order is the focus order (accessibility.md): skip link, sidebar, header, content.
 */
export function AppShell({ sidebar, children, sidebarCollapsed = false, sidebarWidth = null, className }: Props) {
  return (
    <SidebarProvider initialCollapsed={sidebarCollapsed} initialWidth={sidebarWidth}>
      <div className={cx('flex h-dvh bg-surface-bg md:p-8 lg:pl-0', className)}>
        <SkipLink href={`#${contentId}`} />
        <SidebarDock>{sidebar}</SidebarDock>
        <SidebarDrawer>{sidebar}</SidebarDrawer>
        <div className="flex min-w-0 flex-1 flex-col md:gap-8">{children}</div>
      </div>
    </SidebarProvider>
  );
}
