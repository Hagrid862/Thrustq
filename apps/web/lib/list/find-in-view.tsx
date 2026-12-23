'use client';

/**
 * "Find in view" (#706): words that narrow the list or the board on screen by title and ID, for as long as the bar is
 * open. It is not a filter: it is not in the address, not saved with a view and gone with the page.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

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
};

const FindContext = createContext<FindInView | null>(null);

export const useFindInView = () => useContext(FindContext);

/** The words the view is narrowed by: empty without a bar. */
export function useFindText(): string {
  return useContext(FindContext)?.text.trim() ?? '';
}

/** A list or a board says how many issues it shows while it is narrowed. */
export function useReportFindCount(count: number): void {
  const find = useContext(FindContext);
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
  }, []);

  const value = useMemo<FindInView>(
    () => ({ open, text, setText, show, close, focusRequest, count, report }),
    [open, text, show, close, focusRequest, count],
  );
  return <FindContext.Provider value={value}>{children}</FindContext.Provider>;
}
