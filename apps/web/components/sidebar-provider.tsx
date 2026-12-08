'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { clampSidebarWidth, saveSidebarCollapsed, saveSidebarWidth } from '../lib/sidebar-state';

/**
 * From 1024 px the sidebar is docked: it collapses to width 0 and peeks on hover. Below it is hidden and opens as
 * the overlay (768–1023) or the drawer (phone). The same value as Tailwind's `lg`, which the shell's classes use.
 */
export const DOCKED_QUERY = '(min-width: 1024px)';

/** The id of the docked sidebar panel, for `aria-controls` on the header toggle and the resize handle. */
export const sidebarPanelId = 'sidebar-panel';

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
   * closes the overlay or drawer below. The command #77 registers in the shortcut registry.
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

/** `⌘\` on macOS, `Ctrl \` elsewhere (layout.md). */
export function isToggleSidebarKey(event: KeyboardEvent) {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === '\\';
}

type Props = {
  /** Read from the cookies by the server, so the first render already has them. */
  initialCollapsed: boolean;
  initialWidth: number | null;
  children: ReactNode;
};

/**
 * Holds the sidebar's state for the shell: the dock, the overlay and drawer, and the header's toggle read it.
 *
 * Binds `⌘\` itself until the shortcut registry exists; #77 moves the binding there (calling `toggle`) and
 * deletes the listener below.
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

  // `Esc` hides the peeking sidebar, like moving the pointer away.
  useEffect(() => {
    if (!peeking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setPeeking(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [peeking]);

  // Local `⌘\` until #77.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !isToggleSidebarKey(event)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggle]);

  const value = useMemo(
    () => ({ collapsed, setCollapsed, width, setWidth, peeking, setPeeking, drawerOpen, setDrawerOpen, toggle }),
    [collapsed, setCollapsed, width, setWidth, peeking, drawerOpen, toggle],
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}
