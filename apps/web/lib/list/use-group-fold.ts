'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';

/** Lurt's `--lurt-duration-base` and `--lurt-ease-standard`: what `motion-fold` uses. */
const TIMING: KeyframeAnimationOptions = { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

/** What the clones must not carry, or the selection and the row shortcuts would take them for rows. */
const IDENTITY = ['id', 'data-item-key', 'data-issue-id', 'data-selection-item', 'data-fold-key', 'tabindex', 'href'];

type Pending = {
  header: string;
  closing: boolean;
  /** Where each drawn header and row was, by its key. */
  tops: Map<string, number>;
  /** The rows that are about to go, copied, with where each was under the header. */
  ghosts: { node: HTMLElement; top: number }[];
  /** How much of the closing group was in view. */
  height: number;
  /** The list's height before the change. */
  listHeight: number;
};

const keyOf = (element: Element) => element.getAttribute('data-fold-key') ?? element.getAttribute('data-item-key');

const drawn = (list: HTMLElement) => [...list.children].filter((child) => keyOf(child) !== null) as HTMLElement[];

/** The rows drawn between a header and the next one. */
function rowsUnder(list: HTMLElement, header: string): HTMLElement[] {
  const items = drawn(list);
  const start = items.findIndex((item) => keyOf(item) === header);
  if (start < 0) return [];
  const rows = items.slice(start + 1);
  const end = rows.findIndex((item) => item.hasAttribute('data-fold-key'));
  return end < 0 ? rows : rows.slice(0, end);
}

/** The bottom edge of what shows the list: its scroll container's, or the window's. */
function viewBottom(list: HTMLElement): number {
  return Math.min(list.closest('main')?.getBoundingClientRect().bottom ?? window.innerHeight, window.innerHeight);
}

function ghostCopy(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const attribute of IDENTITY) node.removeAttribute(attribute);
  }
  return copy;
}

/**
 * The fold of a group of the virtualized list. Its rows are flat siblings with a fixed height each, so there is no box
 * to fold: what moves is measured before the change and played after it. Opening, the new rows slide out from under
 * the header while what follows moves down with them; closing, copies of the rows slide back under it. Transforms
 * only, so the list's layout and its windowing see the end state at once. With reduced motion the rows only fade.
 *
 * Call the returned function with the header's key **before** the state that opens or closes it changes.
 */
export function useGroupFold(list: React.RefObject<HTMLElement | null>, items: unknown) {
  const pending = useRef<Pending | null>(null);

  const capture = useCallback(
    (header: string, closing: boolean) => {
      const root = list.current;
      // No Web Animations (a test, an old browser): the group just opens or closes.
      if (!root || typeof root.animate !== 'function') return;
      const tops = new Map(drawn(root).map((item) => [keyOf(item) as string, item.getBoundingClientRect().top]));
      const head = drawn(root).find((item) => keyOf(item) === header);
      if (!head) return;
      const under = head.getBoundingClientRect().bottom;
      const room = Math.max(0, viewBottom(root) - under);
      const rows = closing ? rowsUnder(root, header) : [];
      const last = rows.at(-1)?.getBoundingClientRect().bottom ?? under;
      pending.current = {
        header,
        closing,
        tops,
        ghosts: rows
          .map((row) => ({ node: ghostCopy(row), top: row.getBoundingClientRect().top - under }))
          .filter((ghost) => ghost.top < room),
        height: Math.min(room, Math.max(0, last - under)),
        listHeight: root.getBoundingClientRect().height,
      };
    },
    [list],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the items change, which is when a fold lands
  useLayoutEffect(() => {
    if (!pending.current) return;
    // A frame later, before it is painted: the window has picked the rows of the new layout by then.
    const frame = requestAnimationFrame(() => {
      const change = pending.current;
      pending.current = null;
      const root = list.current;
      if (change && root) play(root, change);
    });
    return () => cancelAnimationFrame(frame);
  }, [items]);

  return capture;
}

function play(root: HTMLElement, { header, closing, tops, ghosts, height, listHeight }: Pending) {
  const head = drawn(root).find((item) => keyOf(item) === header);
  if (!head) return;
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const under = head.getBoundingClientRect().bottom;
  const rows = closing ? [] : rowsUnder(root, header);
  const room = Math.max(0, viewBottom(root) - under);
  const distance = closing
    ? height
    : Math.min(room, Math.max(0, (rows.at(-1)?.getBoundingClientRect().bottom ?? under) - under));

  if (closing && ghosts.length > 0) {
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('inert', '');
    layer.dataset.foldGhost = '';
    layer.className = 'pointer-events-none absolute inset-x-0 overflow-hidden';
    layer.style.top = `${under - root.getBoundingClientRect().top}px`;
    layer.style.height = `${height}px`;
    const inner = document.createElement('div');
    inner.className = 'relative h-full';
    for (const { node, top } of ghosts) {
      node.style.position = 'absolute';
      node.style.insetInline = '0';
      node.style.top = `${top}px`;
      inner.append(node);
    }
    layer.append(inner);
    root.append(layer);
    const leaving = still
      ? inner.animate([{ opacity: 1 }, { opacity: 0 }], { ...TIMING, fill: 'forwards' })
      : inner.animate([{ transform: 'none' }, { transform: `translateY(${-height}px)` }], {
          ...TIMING,
          fill: 'forwards',
        });
    const done = () => layer.remove();
    leaving.finished.then(done, done);
  }

  if (!still) {
    // Rows that slide down to where they were would stretch the page for a moment: the list keeps its height meanwhile.
    if (closing) root.style.minHeight = `${listHeight}px`;
    for (const item of drawn(root)) {
      if (rows.includes(item)) continue;
      const top = item.getBoundingClientRect().top;
      const was = tops.get(keyOf(item) as string) ?? (top >= under ? top + (closing ? distance : -distance) : top);
      const delta = Math.max(-distance, Math.min(distance, was - top));
      if (delta === 0) continue;
      item.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], TIMING);
    }
    if (closing) setTimeout(() => root.style.removeProperty('min-height'), Number(TIMING.duration));
  }

  for (const row of rows) {
    if (still || distance === 0) {
      row.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
      continue;
    }
    row.animate(slideOut(row.getBoundingClientRect().top - under, row.offsetHeight, distance), TIMING);
  }
}

/**
 * The keyframes of a row that comes out from under the header: it starts `distance` higher, and what of it is above the
 * header's edge is clipped. `top` is where it ends, under that edge.
 */
export function slideOut(top: number, height: number, distance: number): Keyframe[] {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
  const at = (progress: number): Keyframe => ({
    offset: progress,
    transform: `translateY(${-distance * (1 - progress)}px)`,
    clipPath: `inset(${clamp(distance * (1 - progress) - top, height)}px 0px 0px 0px)`,
  });
  // The clip changes its pace where the row's bottom and then its top pass the edge.
  const turns = [1 - (top + height) / distance, 1 - top / distance].map((progress) => clamp(progress, 1));
  return [...new Set([0, ...turns, 1])].sort((a, b) => a - b).map(at);
}
