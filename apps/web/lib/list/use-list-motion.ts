'use client';

import { type RefObject, useLayoutEffect, useRef } from 'react';

/** Lurt's `--lurt-duration-base` and `--lurt-ease-standard`, and its quicker way out. */
const ENTER: KeyframeAnimationOptions = { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
const LEAVE: KeyframeAnimationOptions = { duration: 160, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' };

/** What a row's copy must not carry, or the selection, the shortcuts and the focus rules would take it for a row. */
const IDENTITY = [
  'id',
  'data-motion-key',
  'data-row',
  'data-notification-id',
  'data-selection-item',
  'data-selected',
  'data-unread',
  'aria-label',
  'aria-current',
  'tabindex',
  'href',
  'for',
];

type Drawn = { node: HTMLElement; top: number; left: number; width: number; cells: number[] };
type Snapshot = { keys: readonly string[]; rows: ReadonlyMap<string, Drawn>; height: number };

/** How far a row is from its place just now, on its way there. */
function shiftOf(node: HTMLElement): { x: number; y: number } {
  if (!node.getAnimations?.().length) return { x: 0, y: 0 };
  const { m41, m42 } = new DOMMatrixReadOnly(getComputedStyle(node).transform);
  return { x: m41 || 0, y: m42 };
}

/** The places of the rows, which a row still on its way there counts as in: the next change starts from them. */
function measure(root: HTMLElement): Map<string, Drawn> {
  const origin = root.getBoundingClientRect();
  const rows = new Map<string, Drawn>();
  for (const node of root.querySelectorAll<HTMLElement>('[data-motion-key]')) {
    const box = node.getBoundingClientRect();
    const shift = shiftOf(node);
    rows.set(node.dataset.motionKey as string, {
      node,
      top: box.top - shift.y - origin.top + root.scrollTop,
      left: box.left - shift.x - origin.left + root.scrollLeft,
      width: box.width,
      // A table row has no width of its own once it is out of its table: its cells' are kept.
      cells: node.tagName === 'TR' ? [...node.children].map((cell) => cell.getBoundingClientRect().width) : [],
    });
  }
  return rows;
}

/** A copy of a row that has left, where it was, which fades out. */
function fadeOut(root: HTMLElement, { node, top, left, width, cells }: Drawn) {
  const copy = node.cloneNode(true) as HTMLElement;
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const attribute of IDENTITY) element.removeAttribute(attribute);
  }
  let ghost = copy;
  if (node.tagName === 'TR') {
    const table = document.createElement('table');
    table.className = node.closest('table')?.className ?? '';
    table.style.tableLayout = 'fixed';
    cells.forEach((cell, index) => {
      const child = copy.children[index] as HTMLElement | undefined;
      if (child) child.style.width = `${cell}px`;
    });
    table.createTBody().append(copy);
    ghost = table;
  }
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.dataset.motionGhost = '';
  Object.assign(ghost.style, {
    position: 'absolute',
    top: `${top}px`,
    left: `${left}px`,
    width: `${width}px`,
    margin: '0',
    pointerEvents: 'none',
  });
  root.append(ghost);
  const done = () => ghost.remove();
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], LEAVE).finished.then(done, done);
}

/**
 * The motion of a list's rows, or of a grid's tiles: one that comes fades in, one that goes fades out where it was, and
 * the rest slide to their new places. Rows carry `data-motion-key`; the element of `ref` holds them and is positioned.
 * It works for a windowed list too, since only a change of `keys` moves anything, never scrolling. With reduced motion
 * rows only fade. `keys` are all the rows of the list in order, `null` while they aren't known.
 */
export function useListMotion(ref: RefObject<HTMLElement | null>, keys: readonly string[] | null) {
  const last = useRef<Snapshot | null>(null);
  const held = useRef<number | undefined>(undefined);

  // After every render: the places of the rows are what the next change starts from.
  useLayoutEffect(() => {
    const root = ref.current;
    // No Web Animations (a test, an old browser): rows just come and go.
    if (!root || !keys || typeof root.animate !== 'function') {
      last.current = null;
      return;
    }
    const rows = measure(root);
    const before = last.current;
    const height = root.getBoundingClientRect().height;
    last.current = { keys, rows, height };
    if (!before || before.keys === keys || before.keys.join() === keys.join()) return;

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const were = new Set(before.keys);
    for (const [key, row] of rows) {
      if (!were.has(key)) {
        row.node.animate(
          still
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: 'translateY(-4px)' },
                { opacity: 1, transform: 'none' },
              ],
          ENTER,
        );
        continue;
      }
      const was = before.rows.get(key);
      if (still || !was || (Math.abs(was.top - row.top) < 1 && Math.abs(was.left - row.left) < 1)) continue;
      // One that is still moving goes on from where it is seen. A grid's tiles also move across.
      const shift = shiftOf(row.node);
      const [x, y] = [was.left + shift.x - row.left, was.top + shift.y - row.top];
      const from = Math.abs(x) < 1 ? `translateY(${y}px)` : `translate(${x}px, ${y}px)`;
      row.node.animate([{ transform: from }, { transform: 'none' }], ENTER);
    }
    const are = new Set(keys);
    for (const [key, row] of before.rows) {
      if (!are.has(key)) fadeOut(root, row);
    }
    // A list that got shorter keeps its height while rows are still on their way up: a box that clips (the table's,
    // which scrolls sideways) would cut them.
    if (height < before.height) {
      root.style.minHeight = `${before.height}px`;
      clearTimeout(held.current);
      held.current = window.setTimeout(() => {
        root.style.removeProperty('min-height');
        // The box it is left with is what the next change starts from.
        if (last.current) last.current = { ...last.current, height: root.getBoundingClientRect().height };
      }, Number(ENTER.duration));
    }
  });
}
