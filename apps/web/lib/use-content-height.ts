import { useCallback, useRef } from 'react';

/**
 * Gives `viewport` the height of what is inside `content`, in pixels, so that a CSS transition on the viewport can carry
 * it from one height to the next. Without a `ResizeObserver` the height stays the content's own.
 */
export function useContentHeight() {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (viewport.current) viewport.current.style.height = `${element.offsetHeight}px`;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { viewport, content };
}
