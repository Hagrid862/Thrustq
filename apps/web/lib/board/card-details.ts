import type { Query } from '../store';
import { useQuery } from '../store';

/** Sub-issues done of all (components.md, `board/card`: "2/5"). `null` when the issue has none. */
export type SubIssueProgress = { done: number; total: number };

export function selectSubIssueProgress(query: Query, issueId: string): SubIssueProgress | null {
  const ids = query.ids('issuesByParent', issueId);
  if (ids.length === 0) return null;
  let done = 0;
  for (const id of ids) if (query.row('issue', id)?.status === 'done') done++;
  return { done, total: ids.length };
}

export function selectCommentCount(query: Query, issueId: string): number {
  return query.ids('commentsByIssue', issueId).length;
}

export function useSubIssueProgress(issueId: string): SubIssueProgress | null {
  return useQuery(`sub-progress:${issueId}`, (query) => selectSubIssueProgress(query, issueId));
}

export function useCommentCount(issueId: string): number {
  return useQuery(`comment-count:${issueId}`, (query) => selectCommentCount(query, issueId));
}
