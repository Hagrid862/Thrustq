import { z } from 'zod';

/**
 * The priorities, highest first (docs/product/glossary.md). Sorting uses this order, so `none`
 * ("No priority" in the UI) is last.
 */
export const issuePrioritySchema = z.enum(['urgent', 'high', 'medium', 'low', 'none']);

export type IssuePriority = z.infer<typeof issuePrioritySchema>;
