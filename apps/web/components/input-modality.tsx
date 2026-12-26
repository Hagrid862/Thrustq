'use client';

import { useEffect } from 'react';

/** Keys that move a highlight or the focus. In a text field, others are typing, which a phone's keyboard does too. */
const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'));

/**
 * Says on `<html>` whether the keyboard or a pointer was used last (`data-input="keyboard"`), for the `keyboard:`
 * variant: a list's highlighted row is a fill, and gets a ring only when keys put it there. CSS can't tell, because a
 * menu moves real focus along with the pointer and a picker never moves it at all.
 */
export function InputModality() {
  useEffect(() => {
    const root = document.documentElement;
    const keys = (event: KeyboardEvent) => {
      if (MOVES.has(event.key) || event.metaKey || event.ctrlKey || !typing(event.target)) {
        root.dataset.input = 'keyboard';
      }
    };
    const pointer = () => {
      delete root.dataset.input;
    };
    // Capture: before anything on the page stops the event.
    window.addEventListener('keydown', keys, true);
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('pointermove', pointer, true);
    return () => {
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('pointermove', pointer, true);
    };
  }, []);
  return null;
}
