'use client';

import { useSyncExternalStore } from 'react';

/** Below Tailwind's `md`: the phone layout (layout.md). */
const PHONE_QUERY = '(max-width: 767px)';

/**
 * Phone web also has one selection and no `A` / `L` in lists (#453); a narrow window with a mouse has them.
 *
 * Phone web has no board (layout.md, platform-differences.md): a window below `md` **and** a touch screen as the main
 * pointer. A desktop window that is just narrow, or a laptop at 200% or 400% browser zoom (640 and 320 CSS px), has
 * a mouse or trackpad (`pointer: fine`), so it keeps the board (WCAG 1.4.4 and 1.4.10: no loss of function).
 * Keep in step with `NO_BOARD_VARIANT` in `project-header.tsx`, the same rule for the first paint.
 */
const NO_BOARD_QUERY = '(max-width: 767px) and (pointer: coarse)';

function subscribeTo(query: string) {
  return (onChange: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => {};
    const list = window.matchMedia(query);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  };
}

const subscribePhone = subscribeTo(PHONE_QUERY);
const subscribeNoBoard = subscribeTo(NO_BOARD_QUERY);

const answers = (query: string) => () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

const snapshotPhone = answers(PHONE_QUERY);
const snapshotNoBoard = answers(NO_BOARD_QUERY);

/** Whether the window is phone width. `false` on the server and in the first client render. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, snapshotPhone, () => false);
}

/** `useNoBoard` asked once, for an effect: right also in the pass that hydrates. */
export const isNoBoard = (): boolean => snapshotNoBoard();

/** Whether this is phone web, which shows the list only. `false` on the server and in the first client render. */
export function useNoBoard(): boolean {
  return useSyncExternalStore(subscribeNoBoard, snapshotNoBoard, () => false);
}
