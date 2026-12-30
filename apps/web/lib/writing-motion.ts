/**
 * The motion of what is written: comments, replies and updates. Lurt's classes cover what is mounted on a condition
 * (`Appear`); these cover rows of a list and a text that takes its editor's place.
 */
import { useRef } from 'react';

const arriving =
  'transition-[opacity,translate] duration-(--lurt-duration-base) starting:translate-y-1 starting:opacity-0';

/**
 * Says which rows of a list came after it was first drawn: those come in with motion, and what was there is simply
 * there. `null` while the list is still being read.
 */
export function useArrivals(keys: readonly string[] | null) {
  const first = useRef<ReadonlySet<string> | null>(null);
  if (keys) first.current ??= new Set(keys);
  return (key: string) => (first.current !== null && !first.current.has(key) ? arriving : undefined);
}

/** The class of a text shown again after its editor: it fades back in. A text nobody has edited is simply there. */
export function useFadeBack(editing: boolean) {
  const edited = useRef(false);
  edited.current ||= editing;
  return edited.current ? 'transition-opacity duration-(--lurt-duration-quick) starting:opacity-0' : undefined;
}

/**
 * Folds a row away ahead of deleting what it shows, which would take it off the page at once. Answers how to bring it
 * back, for a deletion that didn't happen.
 */
export async function foldAway(row: HTMLElement | null): Promise<() => void> {
  if (!row?.animate) return () => {};
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const animation = row.animate(
    still
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { height: `${row.offsetHeight}px`, opacity: 1, overflow: 'clip' },
          { height: '0px', minHeight: 0, paddingBlock: 0, opacity: 0, overflow: 'clip' },
        ],
    { duration: 200, easing: 'ease', fill: 'forwards' },
  );
  await animation.finished.catch(() => {});
  return () => animation.cancel();
}
