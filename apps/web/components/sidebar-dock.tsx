'use client';

import { Sidebar as LurtSidebar, ResizeHandle } from '@lurtia/lurt';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '../lib/sidebar-state';
import { currentItem } from './sidebar-item';
import { SidebarLandmark } from './sidebar-landmark';
import { sidebarPanelId, useSidebar } from './sidebar-provider';

type Props = {
  /** The `Sidebar`. */
  children: ReactNode;
};

/**
 * The docked sidebar from 1024 px (layout.md, "Sidebar behavior"); not drawn below, where `SidebarDrawer` takes over.
 * Lurt's docked variant: no background of its own, it lies on the page and tucks under the cards beside it.
 *
 * - Shown: 264 wide, or the width it was dragged to (200–320) with the handle on its edge.
 * - Icons only: a 68 px rail. A row's label comes out over the cards while it is hovered or focused.
 * - Hidden: slides under the cards and is `inert`, out of the tab order and the accessibility tree.
 */
export function SidebarDock({ children }: Props) {
  const sidebar = useSidebar();
  if (!sidebar) throw new Error('SidebarDock renders inside SidebarProvider.');

  const { mode, setMode, width, setWidth } = sidebar;
  const value = width ?? SIDEBAR_DEFAULT_WIDTH;
  // Hidden, it keeps the shape it had, so it leaves and comes back as it was.
  const [shape, setShape] = useState<'expanded' | 'rail'>(mode === 'rail' ? 'rail' : 'expanded');
  if (mode !== 'hidden' && mode !== shape) setShape(mode);

  return (
    <LurtSidebar
      id={sidebarPanelId}
      // The landmark is the `nav` in it.
      role="none"
      variant="docked"
      density="compact"
      mode={mode}
      onModeChange={setMode}
      value={currentItem}
      className="px-3 py-2 max-lg:hidden"
      style={shape === 'expanded' ? ({ '--sidebar-width': `${value}px` } as CSSProperties) : undefined}
    >
      <SidebarLandmark>
        {children}
        {mode === 'expanded' && (
          <ResizeHandle
            aria-label="Resize sidebar"
            // With a mouse the grip shows under the pointer, on focus and while dragged; on touch it is always there.
            className="pointer-fine:not-hover:not-focus-visible:not-data-resizing:*:bg-transparent"
            aria-controls={sidebarPanelId}
            value={value}
            onValueChange={(next) => setWidth(next)}
            onValueCommitted={(next) => setWidth(next === SIDEBAR_DEFAULT_WIDTH ? null : next, true)}
            min={SIDEBAR_MIN_WIDTH}
            max={SIDEBAR_MAX_WIDTH}
            resetValue={SIDEBAR_DEFAULT_WIDTH}
          />
        )}
      </SidebarLandmark>
    </LurtSidebar>
  );
}
