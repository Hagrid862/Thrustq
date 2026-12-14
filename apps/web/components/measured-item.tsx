'use client';

import { type ComponentPropsWithoutRef, useCallback, useLayoutEffect, useRef } from 'react';

type Props = Omit<ComponentPropsWithoutRef<'li'>, 'children'> & {
  issueId: string;
  /** Called with the slot's height when it is first drawn and whenever it changes. */
  onHeight: (issueId: string, height: number) => void;
  /** Also receives the slot's element, for whatever else needs it (the drag library, #192). Keep it stable. */
  slotRef?: (element: HTMLLIElement | null) => void;
  children: React.ReactNode;
};

/**
 * A slot of a virtualized column whose height isn't known beforehand: reports its own height to the column, which
 * lays out the cards that aren't drawn from the heights it has seen. Without `ResizeObserver` (a test, an old
 * browser) it reports once.
 */
export function MeasuredItem({ issueId, onHeight, slotRef, children, ...rest }: Props) {
  const ref = useRef<HTMLLIElement>(null);
  const setRef = useCallback(
    (element: HTMLLIElement | null) => {
      ref.current = element;
      slotRef?.(element);
    },
    [slotRef],
  );

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const report = () => {
      const height = element.getBoundingClientRect().height;
      // A hidden or unlaid-out element reports 0: that is not a height, keep the guess.
      if (height > 0) onHeight(issueId, height);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [issueId, onHeight]);

  return (
    <li {...rest} ref={setRef}>
      {children}
    </li>
  );
}
