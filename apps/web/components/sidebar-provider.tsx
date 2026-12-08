'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useEscape, useShortcut } from '../lib/shortcuts/hooks';
import { clampSidebarWidth, saveSidebarCollapsed, saveSidebarWidth } from '../lib/sidebar-state';

/**
 * From 1024 px the sidebar is docked: it collapses to width 0 and peeks on hover. Below it is hidden and opens as
 * the overlay (768–1023) or the drawer (phone). The same value as Tailwind's `lg`, which the shell's classes use.
 */
export const DOCKED_QUERY = '(min-width: 1024px)';

/** The id of the docked sidebar panel, for `aria-controls` on the header toggle and the resize handle. */
export const sidebarPanelId = 'sidebar-panel';

/** Marks the overlay or drawer, the one dialog `⌘\` still works over (it closes it). */
export const sidebarDrawerAttribute = 'data-sidebar-drawer';

export type SidebarState = {
  /** Docked sidebar collapsed to width 0 (from 1024 px). Remembered per browser. */
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  /** The dragged width, or `null` for the default (240 from 1280 px, 220 below). Remembered per browser. */
  width: number | null;
  /** Sets the width while dragging; `persist` remembers it (on release, or per key press). */
  setWidth: (width: number | null, persist?: boolean) => void;
  /** The collapsed sidebar shown as a level-3 overlay while the pointer is over the left 8 px or the sidebar. */
  peeking: boolean;
  setPeeking: (peeking: boolean) => void;
  /** The overlay (768–1023 px) or the phone drawer is open. */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  /**
   * "Toggle sidebar" (`⌘\`, the header button): collapses or expands the docked sidebar from 1024 px, opens or
   * closes the overlay or drawer below.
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
  initialCollapsed: boolean;
  initialWidth: number | null;
  children: ReactNode;
};

/**
 * Holds the sidebar's state for the shell: the dock, the overlay and drawer, and the header's toggle read it.
 * Binds "Toggle sidebar" (`⌘\`) and the `Esc` that hides the peeking sidebar in the shortcut registry.
 */
export function SidebarProvider({ initialCollapsed, initialWidth, children }: Props) {
  const [collapsed, setCollapsedState] = useState(initialCollapsed);
  const [width, setWidthState] = useState(initialWidth);
  const [peeking, setPeeking] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const setCollapsed = useCallback((next: boolean) => {
    setCollapsedState(next);
    setPeeking(false);
    saveSidebarCollapsed(next);
  }, []);

  const setWidth = useCallback((next: number | null, persist = false) => {
    const value = next === null ? null : clampSidebarWidth(next);
    setWidthState(value);
    if (persist) saveSidebarWidth(value);
  }, []);

  const toggle = useCallback(() => {
    if (isDocked()) setCollapsed(!collapsed);
    else setDrawerOpen((open) => !open);
  }, [collapsed, setCollapsed]);

  // Widening the window past 1023 px docks the sidebar, so an open overlay or drawer has nothing left to do.
  useEffect(() => {
    const query = window.matchMedia(DOCKED_QUERY);
    const onChange = () => {
      if (query.matches) setDrawerOpen(false);
      else setPeeking(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useShortcut('toggle-sidebar', toggle, {
    inOverlay: (overlay) => overlay.hasAttribute(sidebarDrawerAttribute),
  });
  // `Esc` hides the peeking sidebar, like moving the pointer away. It opens by hover, so also while typing.
  useEscape(() => setPeeking(false), { enabled: peeking, whileTyping: true });

  const value = useMemo(
    () => ({ collapsed, setCollapsed, width, setWidth, peeking, setPeeking, drawerOpen, setDrawerOpen, toggle }),
    [collapsed, setCollapsed, width, setWidth, peeking, drawerOpen, toggle],
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}
