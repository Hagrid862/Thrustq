'use client';

import { createContext, type MouseEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** How long a row that became current is watched, as rows that just came are still opening, and the room left around it. */
const REVEAL_MS = 500;
const REVEAL_ROOM = 4;
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown'] as const;

/**
 * The page a link of the sidebar was opened to. The person picked it where the rows stood, so they stay there: in the
 * other copy of the sidebar too (the drawer, opened again).
 */
let picked: string | null = null;

type Reveal = (row: RefObject<HTMLElement | null>) => (() => void) | undefined;

/** For a row that became current. Outside a sidebar it does nothing. */
export const RevealRow = createContext<Reveal>(() => undefined);

/**
 * Keeps the rows where the person left them. Only a page reached from outside the sidebar (the command menu, a link in the
 * page, Back, a fresh load) may move them, and only when its row is out of sight: then they scroll to it, once per page.
 */
export function useSidebarReveal(pathname: string | null) {
  const page = useRef(pathname);
  /** The page whose row was seen to: another row of it becoming current (a favorite taken out) moves nothing. */
  const seen = useRef<string | null>(null);

  // Before the rows' effects, which ask about the page...
  useLayoutEffect(() => {
    page.current = pathname;
  }, [pathname]);
  // ...and after them: what was known of the page that is left is forgotten.
  useEffect(() => {
    if (seen.current !== pathname) seen.current = null;
    if (picked !== pathname) picked = null;
  }, [pathname]);

  const reveal = useCallback<Reveal>((row) => {
    const at = page.current;
    if (at === seen.current || at === picked) return;
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const end = performance.now() + REVEAL_MS;
    let asked: number | null = null;
    let frame = 0;
    const nav = row.current?.closest('nav');
    const stop = () => {
      cancelAnimationFrame(frame);
      for (const type of TAKES_OVER) nav?.removeEventListener(type, stop);
    };
    // A wheel or a finger on the rows: where they are is the person's again.
    for (const type of TAKES_OVER) nav?.addEventListener(type, stop, { passive: true });
    frame = requestAnimationFrame(function step() {
      seen.current = at;
      const link = row.current;
      const box = link?.closest('[data-scrolls]');
      if (link && box) {
        const view = box.getBoundingClientRect();
        const { top, bottom } = link.getBoundingClientRect();
        const by =
          bottom > view.bottom ? bottom - view.bottom + REVEAL_ROOM : top < view.top ? top - view.top - REVEAL_ROOM : 0;
        // Where the box has to be. It stays the same while the box is on its way there, so it is asked for once.
        const to = Math.max(0, Math.min(box.scrollTop + by, box.scrollHeight - box.clientHeight));
        if (by !== 0 && (asked === null || Math.abs(to - asked) > 1)) {
          asked = to;
          box.scrollTo({ top: to, behavior });
        }
      }
      if (performance.now() < end) frame = requestAnimationFrame(step);
    });
    return stop;
  }, []);

  /** Every link of the sidebar, opened by a click or `Enter`; one opened in a new tab leaves this page as it is. */
  const onClickCapture = useCallback((event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    // A dialog or menu a row opened is drawn elsewhere: its links are not the sidebar's.
    if (link instanceof HTMLAnchorElement && event.currentTarget.contains(link)) picked = link.pathname;
  }, []);

  return { reveal, onClickCapture };
}
