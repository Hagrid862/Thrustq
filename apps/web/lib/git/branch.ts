import { DEFAULT_GIT_BRANCH_FORMAT, gitBranchName, hasIssueNumber } from '@thrustq/shared';
import { issueKey } from '../issue/issue-key';
import type { Query } from '../store';

/** The workspace's branch name format: the synced setting, or the default while no owner has set one. */
export const selectBranchFormat = (query: Query): string =>
  query.rows('git_settings')[0]?.branch_format ?? DEFAULT_GIT_BRANCH_FORMAT;

/**
 * The branch name of an issue for this person, or `null` while the issue has no number yet or the copy doesn't hold what
 * the name is made of.
 */
export function selectBranchName(query: Query, issueId: string, userId: string): string | null {
  const issue = query.row('issue', issueId);
  const project = issue ? query.row('project', issue.project_id) : undefined;
  const user = query.row('user', userId);
  if (!issue || !project || !user || !hasIssueNumber(issue)) return null;
  return gitBranchName(selectBranchFormat(query), {
    key: issueKey(project.prefix, issue),
    title: issue.title,
    name: user.name,
    email: user.email,
  });
}
