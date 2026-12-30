'use client';

/**
 * "Find in view" (#706): words that narrow the list or the board on screen by title and ID, for as long as the bar is
 * open. It is not a filter: it is not in the address, not saved with a view and gone with the page.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { contentId } from '../../components/app-shell';
import { restoreLostFocus } from '../focus';

export type FindInView = {
  open: boolean;
  /** What is typed; empty while the bar is closed. */
  text: string;
  setText: (text: string) => void;
  /** Opens the bar, or goes back to it, with its field focused. */
  show: () => void;
  close: () => void;
  /** Grows with each `show`, so the field takes focus again when it is open already. */
  focusRequest: number;
  /** How many issues the words leave on screen; `null` while nothing is typed. */
  count: number | null;
  report: (count: number | null) => void;
  /** Whether a list or a board is on screen to narrow: without one the key is the browser's find. */
  available: boolean;
  /** A list or a board says it is on screen; the result takes that back. */
  register: () => () => void;
};

const FindContext = createContext<FindInView | null>(null);

export const useFindInView = () => useContext(FindContext);

/** The words the view is narrowed by: empty without a bar. */
export function useFindText(): string {
  return useContext(FindContext)?.text.trim() ?? '';
}

/** A list or a board says it is there to be narrowed, and how many issues it shows while it is. */
export function useReportFindCount(count: number): void {
  const find = useContext(FindContext);
  const register = find?.register;
  useEffect(() => register?.(), [register]);
  const report = find?.report;
  const finding = Boolean(find?.text.trim());
  useEffect(() => {
    if (!report || !finding) return;
    report(count);
    return () => report(null);
  }, [report, finding, count]);
}

export function FindInViewProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [focusRequest, setFocusRequest] = useState(0);
  const [count, report] = useState<number | null>(null);
  const [targets, setTargets] = useState(0);
  const register = useCallback(() => {
    setTargets((n) => n + 1);
    return () => setTargets((n) => n - 1);
  }, []);
  const available = targets > 0;
  // Where focus was when the bar opened: it goes back there when the bar closes.
  const from = useRef<Element | null>(null);

  const show = useCallback(() => {
    const active = document.activeElement;
    if (!active?.closest('[data-find-bar]')) from.current = active;
    setOpen(true);
    setFocusRequest((request) => request + 1);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setText('');
    const back = from.current;
    from.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    // The row it was on may have been left out by the words, and is drawn again as a new node.
    else restoreLostFocus(() => document.getElementById(contentId)?.focus({ preventScroll: true }));
  }, []);

  const value = useMemo<FindInView>(
    () => ({ open, text, setText, show, close, focusRequest, count, report, available, register }),
    [open, text, show, close, focusRequest, count, available, register],
  );
  return <FindContext.Provider value={value}>{children}</FindContext.Provider>;
}
