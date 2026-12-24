import { z } from 'zod';

/** The fixed workflow, in workflow order (docs/product/glossary.md). List groups use their own order. */
export const issueStatusSchema = z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled']);

export type IssueStatus = z.infer<typeof issueStatusSchema>;

/** Done and canceled: no work left. */
export const isClosedStatus = (status: IssueStatus): boolean => status === 'done' || status === 'canceled';
