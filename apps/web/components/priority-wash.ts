/** A faint wash of the priority from the top left corner. "No priority" has none. */
export const PRIORITY_TINT = {
  urgent: 'card-wash [--wash:color-mix(in_srgb,var(--priority-urgent)_16%,transparent)]',
  high: 'card-wash [--wash:color-mix(in_srgb,var(--label-orange)_14%,transparent)]',
  medium: 'card-wash [--wash:color-mix(in_srgb,var(--label-blue)_14%,transparent)]',
  low: 'card-wash [--wash:color-mix(in_srgb,var(--status-backlog)_10%,transparent)]',
  none: '',
} as const;
