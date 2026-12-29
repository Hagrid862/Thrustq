'use client';

import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * How many of a row of wrapped items are on a line after the first, given the top of each in order: the items the row
 * is too narrow for. The row is a flex container that wraps and shows one line, so what does not fit goes down a line
 * and out of sight, and is counted here (the filter bar's "+n" chip, #422). Items are in order, so those that wrapped
 * are the last ones. `line` is the top of the first line, when something not counted can be alone on it.
 */
export function overflowCount(tops: readonly number[], line = tops[0]): number {
  if (line === undefined) return 0;
  return tops.filter((top) => top > line).length;
}

/**
 * How many children of the list do not fit on its first line. The list must wrap (`flex-wrap`) and clip to one line
 * (a fixed height and `overflow-hidden`); the children that wrapped are still laid out, so each is measured. It looks
 * again whenever the list changes size (a window resize, the panel opening beside it, the "+n" chip appearing next to
 * it), whenever a child comes, goes or changes width, and whenever `deps` change (the chips). A child that is on its
 * way out (`data-ending-style`) is not counted, but it still holds its place until it is gone. With no layout (a
 * server render, a test with none) nothing overflows.
 */
export function useChipOverflow(list: RefObject<HTMLElement | null>, deps: readonly unknown[]): number {
  const [count, setCount] = useState(0);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const children = [...element.children] as HTMLElement[];
      const line = children.length ? Math.min(...children.map((child) => child.offsetTop)) : undefined;
      const present = children.filter((child) => !child.hasAttribute('data-ending-style'));
      setCount(
        overflowCount(
          present.map((child) => child.offsetTop),
          line,
        ),
      );
    };
    measure();
    // The children too: one that is still opening its width can wrap after the list has stopped changing size.
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resizes?.observe(element);
    for (const child of element.children) resizes?.observe(child);
    // And one that has finished leaving is taken out of the list without the list changing size.
    const removals = new MutationObserver(measure);
    removals.observe(element, { childList: true });
    return () => {
      resizes?.disconnect();
      removals.disconnect();
    };
  }, [list, ...deps]);
  return count;
}
