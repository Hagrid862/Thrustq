import { hasIssueNumber, type SyncRow } from '@thrustq/shared';

/**
 * The ID people read and say, `WEB-42`. An issue the server hasn't numbered yet (created offline) shows `WEB-?` until
 * it syncs (components.md, `sync/indicator`).
 */
export function issueKey(prefix: string, issue: Pick<SyncRow<'issue'>, 'number'>): string {
  return `${prefix}-${hasIssueNumber(issue) ? issue.number : '?'}`;
}
