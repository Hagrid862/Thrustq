'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A box that scrolls shows that there is more: its last rows fade while something is below them. Scrollbars are hidden
 * until touched on many systems, and a list cut between two rows reads as the whole list. `scrolled` says that rows
 * are above it too, for a line at the box's head.
 */
/** How tall the fade is: the current row is kept above it. Less than a row, or the last one reads as turned off. */
const FADE = 24;

export const moreBelowFade = 'data-more:[mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]';

/** Scrolls a box just far enough to show this row above the fade. */
export function keepInView(box: Element, row: Element) {
  const outer = box.getBoundingClientRect();
  const inner = row.getBoundingClientRect();
  if (inner.bottom > outer.bottom - FADE) box.scrollTop += inner.bottom - outer.bottom + FADE;
  else if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top;
}

export function useMoreBelow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [more, setMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const onScroll = useCallback(() => {
    const box = ref.current;
    if (!box) return;
    setMore(box.scrollHeight - box.clientHeight - box.scrollTop > 1);
    setScrolled(box.scrollTop > 0);
  }, []);
  /** Where the current row was last shown: it is brought into view again only when it or the box moves. */
  const shown = useRef('');
  const reveal = useCallback(() => {
    const box = ref.current;
    const row = box?.querySelector('[aria-current="page"]');
    if (!box || !row) {
      shown.current = '';
      return;
    }
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    // Not on every scroll: the person may look elsewhere in the list.
    const place = `${row.getAttribute('href')} ${Math.round(top)} ${box.clientHeight}`;
    if (place === shown.current) return;
    shown.current = place;
    keepInView(box, row);
  }, []);
  // After every render: the rows come from the local copy, and the box does not change size when they do.
  useEffect(() => {
    reveal();
    onScroll();
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      reveal();
      onScroll();
    });
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  });
  return { ref, more, scrolled, onScroll };
}
