'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A box that scrolls shows that there is more: its last rows fade while something is below them. Scrollbars are hidden
 * until touched on many systems, and a list cut between two rows reads as the whole list.
 */
export const moreBelowFade = 'data-more:[mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]';

export function useMoreBelow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [more, setMore] = useState(false);
  const onScroll = useCallback(() => {
    const box = ref.current;
    if (box) setMore(box.scrollHeight - box.clientHeight - box.scrollTop > 1);
  }, []);
  // After every render: the rows come from the local copy, and the box does not change size when they do.
  useEffect(() => {
    onScroll();
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(onScroll);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  });
  return { ref, more, onScroll };
}
