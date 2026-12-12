'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Tailwind's `lg`: from here the filters panel is a card beside the list; below it is an overlay (layout.md). */
export const DESKTOP_QUERY = '(min-width: 1024px)';

/**
 * Whether the window matches a media query. `fallback` is the answer on the server, in the first client render and where
 * `matchMedia` is missing (jsdom), so the markup that was rendered on the server is the one hydration meets.
 */
export function useMediaQuery(query: string, fallback: boolean): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  const snapshot = () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : fallback);
  return useSyncExternalStore(subscribe, snapshot, () => fallback);
}

/** The window is 1024 px or wider: the filters panel is the side card. Wide until known, as the layout is by default. */
export function useDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY, true);
}
