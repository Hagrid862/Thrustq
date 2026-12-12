'use client';

import { useCallback, useMemo, useState } from 'react';

/** Whether the filters panel is open, and the ways to change that. */
export type FiltersPanelState = {
  open: boolean;
  /** The Filter button: opens the panel, or closes it when it is open. */
  toggle: () => void;
  /** A chip's text and "+ Filter": opens the panel, and leaves it open when it already is. */
  show: () => void;
  close: () => void;
};

/**
 * The open state of a page's filters panel (F11, #199). It is the page's own, not remembered: a page opens with the
 * panel closed and its chips showing what is filtered. Which sections are collapsed is remembered (`panel-sections.ts`).
 */
export function useFiltersPanel(): FiltersPanelState {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return useMemo(() => ({ open, toggle, show, close }), [open, toggle, show, close]);
}
