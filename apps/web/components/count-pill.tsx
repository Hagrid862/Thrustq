import type { ReactNode } from 'react';

/** How many there are, in a pill: on a list's header, a board's column and a block of the issue page. */
export function CountPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded-full bg-neutral-soft px-2 text-small-medium text-text-primary tabular-nums">
      {children}
    </span>
  );
}
