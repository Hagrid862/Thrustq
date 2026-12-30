'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useShortcut } from '../lib/shortcuts/hooks';
import { clampSidebarWidth, type SidebarMode, saveSidebarMode, saveSidebarWidth } from '../lib/sidebar-state';

/**
 * From 1024 px the sidebar is docked: shown, icons only or hidden. Below it is out of the page and opens as
 * the overlay (768–1023) or the drawer (phone). The same value as Tailwind's `lg`, which the shell's classes use.
 */
export const DOCKED_QUERY = '(min-width: 1024px)';

/** The id of the docked sidebar panel. */
export const sidebarPanelId = 'sidebar-panel';

/** Marks the overlay or drawer, the one dialog `⌘\` still works over (it closes it). */
export const sidebarDrawerAttribute = 'data-sidebar-drawer';

export type SidebarState = {
  /** The docked sidebar (from 1024 px): shown, icons only or hidden. Remembered per browser. */
  mode: SidebarMode;
  setMode: (mode: SidebarMode) => void;
  /** The dragged width, or `null` for the default. Remembered per browser. */
  width: number | null;
  /** Sets the width while dragging; `persist` remembers it (on release, or per key press). */
  setWidth: (width: number | null, persist?: boolean) => void;
  /** The overlay (768–1023 px) or the phone drawer is open. */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  /**
   * "Toggle sidebar" (`⌘\`): hides the docked sidebar from 1024 px and brings it back as it was, in full or as icons;
   * opens or closes the overlay or drawer below.
   */
  toggle: () => void;
};

const SidebarContext = createContext<SidebarState | null>(null);

/** The sidebar state, or `null` outside the shell (a header rendered on its own, in a test). */
export function useSidebar() {
  return useContext(SidebarContext);
}

function isDocked() {
  return typeof window !== 'undefined' && window.matchMedia(DOCKED_QUERY).matches;
}

type Props = {
  /** Read from the cookies by the server, so the first render already has them. */
  initialMode: SidebarMode;
  initialWidth: number | null;
  children: ReactNode;
};

/**
 * Holds the sidebar's state for the shell: the dock, the overlay and drawer, and the header's button read it.
 * Binds "Toggle sidebar" (`⌘\`) in the shortcut registry. Nothing else changes the mode: the sidebar never hides, opens or
 * peeks by itself.
 */
export function SidebarProvider({ initialMode, initialWidth, children }: Props) {
  const [mode, setModeState] = useState(initialMode);
  // What `⌘\` brings back.
  const [lastShown, setLastShown] = useState<SidebarMode>(initialMode === 'rail' ? 'rail' : 'expanded');
  const [width, setWidthState] = useState(initialWidth);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const setMode = useCallback((next: SidebarMode) => {
    setModeState(next);
    if (next !== 'hidden') setLastShown(next);
    saveSidebarMode(next);
  }, []);

  const setWidth = useCallback((next: number | null, persist = false) => {
    const value = next === null ? null : clampSidebarWidth(next);
    setWidthState(value);
    if (persist) saveSidebarWidth(value);
  }, []);

  const toggle = useCallback(() => {
    if (isDocked()) setMode(mode === 'hidden' ? lastShown : 'hidden');
    else setDrawerOpen((open) => !open);
  }, [mode, lastShown, setMode]);

  // Widening the window past 1023 px docks the sidebar, so an open overlay or drawer has nothing left to do.
  useEffect(() => {
    const query = window.matchMedia(DOCKED_QUERY);
    const onChange = () => {
      if (query.matches) setDrawerOpen(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useShortcut('toggle-sidebar', toggle, {
    inOverlay: (overlay) => overlay.hasAttribute(sidebarDrawerAttribute),
  });

  const value = useMemo(
    () => ({ mode, setMode, width, setWidth, drawerOpen, setDrawerOpen, toggle }),
    [mode, setMode, width, setWidth, drawerOpen, toggle],
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}
