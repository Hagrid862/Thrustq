import { useState } from 'react';

type Kept<T> = {
  /** What the dialog is about, also while it closes. `null` before it was first asked for. */
  target: T | null;
  open: boolean;
  /** Keys the dialog, so that each opening starts anew. */
  opening: number;
};

/**
 * Keeps what a dialog is about while it closes: a dialog taken away with its `target` would vanish without its motion.
 * `target` must keep its identity while it doesn't change, as a value held in state does.
 */
export function useKeptDialog<T>(target: T | null): Kept<T> {
  const [kept, setKept] = useState<Kept<T>>(() => ({ target, open: target !== null, opening: 0 }));
  const open = target !== null;
  if (kept.open === open && (!open || kept.target === target)) return kept;
  const next = {
    target: target ?? kept.target,
    open,
    opening: open && !kept.open ? kept.opening + 1 : kept.opening,
  };
  setKept(next);
  return next;
}
