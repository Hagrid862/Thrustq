import { z } from 'zod';

/**
 * The status categories, in workflow order (docs/product/glossary.md). List groups use their own order. `triage` holds
 * what nobody has accepted yet and `duplicate` what another issue already covers (docs/product/triage.md, #708).
 */
export const issueStatusSchema = z.enum([
  'triage',
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
  'duplicate',
]);

/** The categories work moves through: without `triage` and `duplicate`, which have their own actions. */
export const workflowStatusSchema = issueStatusSchema.exclude(['triage', 'duplicate']);
export type WorkflowStatus = z.infer<typeof workflowStatusSchema>;

export type IssueStatus = z.infer<typeof issueStatusSchema>;

/** Done, canceled and duplicate: no work left. */
export const isClosedStatus = (status: IssueStatus): boolean =>
  status === 'done' || status === 'canceled' || status === 'duplicate';

/** Canceled and duplicate: closed without the work, so progress and SLAs leave them out. */
export const isDroppedStatus = (status: IssueStatus): boolean => status === 'canceled' || status === 'duplicate';
