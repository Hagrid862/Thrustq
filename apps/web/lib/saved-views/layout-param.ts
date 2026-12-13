'use client';

import type { SavedViewLayout } from '@thrustq/shared';
import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

/** The address parameter that carries a layout other than the view's own: `?layout=board`. */
export const LAYOUT_PARAM = 'layout';

/**
 * The layout a saved view shows: the view's own, until the person switches (F19: a change is not saved by itself). The
 * switch is in the address like the filters, so a reload and a shared link keep it, and choosing the view's own layout
 * again leaves no parameter. Only the board and the list exist.
 */
export function useViewLayout(stored: SavedViewLayout): [SavedViewLayout, (next: SavedViewLayout) => void] {
  const search = useSearchParams();
  const param = search.get(LAYOUT_PARAM);
  const layout: SavedViewLayout = param === 'board' || param === 'list' ? param : stored;
  const setLayout = useCallback(
    (next: SavedViewLayout) => {
      const { pathname, search: current, hash } = window.location;
      const params = new URLSearchParams(current);
      if (next === stored) params.delete(LAYOUT_PARAM);
      else params.set(LAYOUT_PARAM, next);
      const text = params.toString();
      window.history.replaceState(null, '', `${pathname}${text ? `?${text}` : ''}${hash}`);
    },
    [stored],
  );
  return [layout, setLayout];
}
