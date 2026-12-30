/**
 * The cells of a list drawn as a native table (projects, initiatives): the column headers filled like a list's bar, and
 * rows as high as a list's, with its corners at their ends and a fill under the pointer. The columns stand closer
 * on a tablet, for them all to fit. The row is `group/row`, and the
 * table `border-separate border-spacing-0`.
 */
export const headCell =
  'h-8 whitespace-nowrap bg-surface-group-header px-3 max-lg:not-first:pl-2 max-lg:not-last:pr-2 text-left text-small-medium text-text-tertiary first:rounded-l-lg first:pl-4 last:rounded-r-lg last:pr-4';

export const bodyCell =
  'h-row whitespace-nowrap px-3 max-lg:not-first:pl-2 max-lg:not-last:pr-2 motion-state first:rounded-l-lg first:pl-4 last:rounded-r-lg last:pr-4 group-hover/row:bg-surface-hover';
