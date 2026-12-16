/**
 * Bulk move to a project (#453): `issue.move` is online only (the server gives the new numbers, ADR 0002), so it lives
 * apart from the changes that work offline, and the screens that send it read the connection guard (`useBulkChange`).
 */
import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import type { BulkRequest } from './bulk';

/** Moving needs the number the server gives: an issue it hasn't numbered yet stays, and so does one already there. */
export function movableIssues(issues: readonly SyncRow<'issue'>[], projectId: string): SyncRow<'issue'>[] {
  return issues.filter((issue) => hasIssueNumber(issue) && issue.project_id !== projectId);
}

export function moveRequests(issues: readonly SyncRow<'issue'>[], projectId: string): BulkRequest[] {
  return movableIssues(issues, projectId).map((issue) => ({
    issueId: issue.id,
    request: { name: 'issue.move', args: { issue_id: issue.id, project_id: projectId } },
  }));
}
