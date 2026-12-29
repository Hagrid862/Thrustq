'use client';

import { type ReactNode, useEffect, useState } from 'react';

/** Faster loads than this show no skeleton at all (prototypes.md, States). */
export const SKELETON_DELAY_MS = 150;

/** Whether `ms` have passed since the component was mounted. */
export function useDelay(ms = SKELETON_DELAY_MS) {
  const [due, setDue] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDue(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);

  return due;
}

type Props = { children: ReactNode; ms?: number };

/**
 * Renders its children only after it has been mounted for `ms`, 150 by default. Mount it when a load
 * starts and unmount it when the data is there, so a quick load never flashes a placeholder.
 */
export function Delayed({ children, ms }: Props) {
  return useDelay(ms) ? children : null;
}
