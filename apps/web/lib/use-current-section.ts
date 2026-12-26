'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** How far under the top of the scrolling box a section starts to count as the one being read. */
const READING_LINE = 96;

/**
 * Which section of a long page is being read: the last one whose top has passed the reading line, and at the very end
 * the last one. A section picked from the list stays current while its top is in sight, also where the page can't scroll
 * it up to the line.
 */
export function useCurrentSection(ids: readonly string[]) {
  const [current, setCurrent] = useState(ids[0]);
  const picked = useRef<string | null>(null);
  const list = useRef(ids);
  list.current = ids;

  useEffect(() => {
    const onScroll = (event: Event) => {
      const box = event.target instanceof Element ? event.target : document.documentElement;
      const sections = list.current.flatMap((id) => {
        const element = document.getElementById(id);
        return element && box.contains(element) ? [{ id, element }] : [];
      });
      if (sections.length === 0) return;
      const { top, bottom } = box.getBoundingClientRect();
      const chosen = sections.find((section) => section.id === picked.current);
      if (chosen) {
        const at = chosen.element.getBoundingClientRect().top;
        if (at >= top - 1 && at < bottom) return;
        picked.current = null;
      }
      const atEnd = box.scrollTop > 0 && box.scrollHeight - box.clientHeight - box.scrollTop < 2;
      const read = atEnd
        ? sections.at(-1)
        : (sections.findLast((section) => section.element.getBoundingClientRect().top - top <= READING_LINE) ??
          sections[0]);
      setCurrent(read?.id);
    };
    // Capture: a scroll doesn't bubble, and the box that scrolls is the shell's.
    document.addEventListener('scroll', onScroll, true);
    return () => document.removeEventListener('scroll', onScroll, true);
  }, []);

  const pick = useCallback((id: string) => {
    picked.current = id;
    setCurrent(id);
  }, []);

  return { current, pick };
}
