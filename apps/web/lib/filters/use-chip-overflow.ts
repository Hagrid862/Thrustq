'use client';

import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * How many of a row of wrapped items are on a line after the first, given the top of each in order: the items the row
 * is too narrow for. The row is a flex container that wraps and shows one line, so what does not fit goes down a line
 * and out of sight, and is counted here (the filter bar's "+n" chip, #422). Items are in order, so those that wrapped
 * are the last ones.
 */
export function overflowCount(tops: readonly number[]): number {
  const first = tops[0];
  if (first === undefined) return 0;
  return tops.filter((top) => top > first).length;
}

/**
 * How many children of the list do not fit on its first line. The list must wrap (`flex-wrap`) and clip to one line
 * (a fixed height and `overflow-hidden`); the children that wrapped are still laid out, so each is measured. It looks
 * again whenever the list changes size (a window resize, the panel opening beside it, the "+n" chip appearing next to
 * it) and whenever `deps` change (the chips). With no layout (a server render, a test with none) nothing overflows.
 */
export function useChipOverflow(list: RefObject<HTMLElement | null>, deps: readonly unknown[]): number {
  const [count, setCount] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `deps` is the caller's list of what changes the children
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () =>
      setCount(overflowCount([...element.children].map((child) => (child as HTMLElement).offsetTop)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, ...deps]);
  return count;
}
