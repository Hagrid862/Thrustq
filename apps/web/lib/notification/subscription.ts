/**
 * Whether a person is subscribed to an issue (P7, #442), from the local copy. It is the same rule the server uses to
 * pick who is told about a comment or a status change (`notify.ts`, #434), so the button and the notifications agree:
 *
 * - the person's own `issue_subscription` row decides when there is one: `true` is a manual subscribe (or a mention,
 *   which stores one, #437) and `false` a manual unsubscribe, which wins over everything below;
 * - without a row the automatic rules decide: they created the issue, the issue is assigned to them now, or they wrote
 *   a comment that still exists on it.
 *
 * `assigned` and `mentioned` notifications do not look at the subscription (they go to the person they are aimed at),
 * so this is the state of "new comment" and "status change" only.
 */
import { subscriptionKey } from '../store/indexes';
import type { Query } from '../store/query';

export function selectSubscribed(query: Query, userId: string, issueId: string): boolean {
  const manualId = query.lookup('subscriptionByUserIssue', subscriptionKey(userId, issueId));
  const manual = manualId === undefined ? undefined : query.row('issue_subscription', manualId);
  if (manual) return manual.subscribed;
  const issue = query.row('issue', issueId);
  if (!issue) return false;
  if (issue.creator_id === userId || issue.assignee_id === userId) return true;
  // `author_id` never changes; a deleted comment leaves the group, which is the change this selector must see.
  return query
    .ids('commentsByIssue', issueId)
    .some((commentId) => query.peek('comment', commentId)?.author_id === userId);
}
