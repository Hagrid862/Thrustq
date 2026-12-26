/**
 * The column headings of a plain list (projects, initiatives, cycles, labels, teams, members): a quiet band like an
 * issue group's header, so every list reads the same way. The rows under it keep 8 px from the card's edges.
 */
export const listHeadClass = 'h-32 bg-surface-group-header text-left text-small-medium text-text-tertiary';

/** A `table` with that band: the heading cells carry it, rounded at both ends, and the rows round their hover. */
export const listTableClass =
  'w-full border-separate border-spacing-0 text-body [&_th[scope=col]:first-child]:rounded-l-8 [&_th[scope=col]:last-child]:rounded-r-8';
