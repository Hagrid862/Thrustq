'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { type ItemRange, type ListLayout, sameRange, visibleRange } from './windowing';

/** Beyond the viewport on each side: about eight rows, so a fast scroll shows no blank edge before the next frame. */
const OVERSCAN = 300;

/** The element that scrolls the list: the nearest ancestor with `overflow-y` auto or scroll, or `null` for the page. */
export function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') return parent;
  }
  return null;
}

/**
 * Which items of a virtualized list to draw (#190). The list lives inside whatever scrolls (the content card), so it
 * finds that ancestor, reads where the viewport sits relative to the list's own top and turns it into a range with
 * `visibleRange`. State changes only when the range does, so scrolling inside a range re-renders nothing.
 *
 * Attach `ref` to the list's element. Before it is measured the range is the top of the list.
 */
export function useWindowedRange<T extends HTMLElement>(layout: ListLayout) {
  const ref = useRef<T>(null);
  const [range, setRange] = useState<ItemRange>(() => visibleRange(layout, 0, 800, OVERSCAN));

  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const scroller = scrollParent(list);

    const measure = () => {
      const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const height = (scroller ? scroller.clientHeight : 0) || window.innerHeight;
      const from = viewTop - list.getBoundingClientRect().top;
      const next = visibleRange(layout, from, from + height, OVERSCAN);
      setRange((previous) => (sameRange(previous, next) ? previous : next));
    };

    measure();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(scroller ?? document.documentElement);
    return () => {
      target.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [layout]);

  return { ref, range };
}
