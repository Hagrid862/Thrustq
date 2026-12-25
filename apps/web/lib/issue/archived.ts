import type { MutationName } from '@thrustq/shared';
import type { Query } from '../store';

/** What a key or a refused change says when it can't act on an issue of an archived project. */
export const ARCHIVED_TEXT = 'This project is archived.';

/** What a change of several issues says about the ones it left out. */
export const skippedText = (count: number) =>
  `${count} ${count === 1 ? 'issue' : 'issues'} in an archived project ${count === 1 ? 'was' : 'were'} left unchanged.`;

const archivedProject = (query: Query, projectId: string) => query.row('project', projectId)?.archived_at != null;

export function isArchived(query: Query, issueId: string): boolean {
  const issue = query.row('issue', issueId);
  return issue !== undefined && archivedProject(query, issue.project_id);
}

/** Following an issue or being reminded of it changes nothing in its project, so it stays possible. */
const FOLLOWING: readonly MutationName[] = ['issue.subscribe', 'issue.unsubscribe', 'issue.set_reminder'];

/**
 * Whether the server would refuse this change as `archived`: it is to an issue (its fields, labels, relations or
 * comments) of an archived project, or into one. Asked when the change is sent, not when a picker, a `⌘K` step or a
 * field was opened, because the project can be archived in between.
 */
export function changesArchived(query: Query, name: MutationName, args: object): boolean {
  if (!/^(issue|issue_relation|comment)\./.test(name) || FOLLOWING.includes(name)) return false;
  const { issue_id, related_issue_id, duplicate_of_id, comment_id, project_id } = args as Partial<
    Record<'issue_id' | 'related_issue_id' | 'duplicate_of_id' | 'comment_id' | 'project_id', string>
  >;
  if (project_id && archivedProject(query, project_id)) return true;
  const commented = comment_id ? query.row('comment', comment_id)?.issue_id : undefined;
  return [issue_id, related_issue_id, duplicate_of_id, commented].some(
    (id) => id !== undefined && isArchived(query, id),
  );
}
