'use client';

import { type CSSProperties, type ReactNode, useState } from 'react';
import { cx } from '../lib/cx';
import { levelThree } from './overlay';
import { sidebarOnOverlay } from './sidebar-item';
import { sidebarPanelId, useSidebar } from './sidebar-provider';
import { SidebarResizeHandle } from './sidebar-resize-handle';

/** Width, collapse and peek move with the sidebar motion token; reduced motion keeps the opacity fade only (globals.css). */
const sidebarMotion = 'duration-(--motion-sidebar) ease-(--motion-sidebar-easing)';

type Props = {
  /** The `Sidebar`. */
  children: ReactNode;
};

/**
 * The docked sidebar from 1024 px (layout.md, "Sidebar behavior"); hidden below, where `SidebarDrawer` takes over.
 *
 * - Open: 240 wide from 1280 px and 220 below, or the width it was dragged to (200–320) with the handle on its edge.
 * - Collapsed: the slot shrinks to the 8 px margin the cards keep from the window edge. Pointing at that strip
 *   peeks the sidebar as a level-3 overlay, 8 px from the edges, until the pointer leaves it (or `Esc`).
 *   While hidden it is `inert`, so it is out of the tab order and the accessibility tree.
 */
export function SidebarDock({ children }: Props) {
  const sidebar = useSidebar();
  const [resizing, setResizing] = useState(false);
  if (!sidebar) throw new Error('SidebarDock renders inside SidebarProvider.');

  const { collapsed, peeking, setPeeking, width } = sidebar;
  const hidden = collapsed && !peeking;

  return (
    <div
      data-collapsed={collapsed || undefined}
      // Through the shell's vertical padding, so the peek strip reaches the top and bottom of the window.
      className={cx(
        'relative -my-8 shrink-0 py-8 max-lg:hidden',
        '[--sidebar-width:--spacing(220)] xl:[--sidebar-width:var(--size-sidebar)]',
        !resizing && cx('transition-[width]', sidebarMotion),
        collapsed ? 'w-8' : 'w-(--sidebar-width)',
      )}
      style={width === null ? undefined : ({ '--sidebar-width': `${width}px` } as CSSProperties)}
      onPointerEnter={collapsed ? () => setPeeking(true) : undefined}
      onPointerLeave={collapsed ? () => setPeeking(false) : undefined}
    >
      <div
        id={sidebarPanelId}
        inert={hidden}
        data-peeking={peeking || undefined}
        className={cx(
          'flex w-(--sidebar-width) transition-[translate,opacity]',
          sidebarMotion,
          collapsed
            ? cx(levelThree, sidebarOnOverlay, 'fixed top-8 bottom-8 left-8 z-40 overflow-hidden rounded-12 pb-8')
            : 'h-full pb-8',
          hidden && '-translate-x-[calc(100%+var(--space-8))] opacity-0',
        )}
      >
        {children}
      </div>
      {!collapsed && <SidebarResizeHandle onResizingChange={setResizing} />}
    </div>
  );
}
