import { z } from 'zod';

// Issue lifecycle: the trash, archiving and the per-team automations (docs/product/issue-lifecycle.md).

/** A deleted issue can be restored for this long; then it is removed for good. */
export const ISSUE_TRASH_DAYS = 30;

/** The periods, in months, a team can choose for auto-close and auto-archive. */
export const LIFECYCLE_MONTHS = [1, 3, 6, 9, 12] as const;

export const lifecycleMonthsSchema = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(9), z.literal(12)]);

export type LifecycleMonths = z.infer<typeof lifecycleMonthsSchema>;
