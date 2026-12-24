// Which status groups of an issue list a person closed (#41, docs/architecture/group-collapse-state.md).
// One setting per account, used by every list. The web applies it optimistically, the API validates with it.
import { z } from 'zod';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';

const collapsedByDefault: ReadonlySet<IssueStatus> = new Set(['done', 'canceled', 'duplicate']);

/** What the person chose. A status that is missing follows the default. */
export const groupCollapseSchema = z.partialRecord(issueStatusSchema, z.boolean());

export type GroupCollapse = z.infer<typeof groupCollapseSchema>;

/** Arguments of the `preference.set_group_collapsed` mutation (ADR 0002). One group per mutation, so changes merge. */
export const setGroupCollapsedSchema = z.strictObject({ status: issueStatusSchema, collapsed: z.boolean() });

export type SetGroupCollapsed = z.infer<typeof setGroupCollapsedSchema>;

export function isGroupCollapsed(saved: GroupCollapse, status: IssueStatus): boolean {
  return saved[status] ?? collapsedByDefault.has(status);
}

export function setGroupCollapsed(saved: GroupCollapse, { status, collapsed }: SetGroupCollapsed): GroupCollapse {
  return { ...saved, [status]: collapsed };
}
