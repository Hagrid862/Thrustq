import type { PullRequestEvent } from './github-payload.js';

// GitHub signs what anybody does on a public repository as it signs what its own people do: anyone can open a pull
// request from a fork, write `fixes WEB-1` in it, or submit a review. So the signature says that GitHub sent it, not that
// someone of the repository meant it.

const OF_THE_REPOSITORY = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Whether what someone does counts, by GitHub's word for them. In a private repository everybody who can do anything was
 * let in, and a private member of an organisation can read as `CONTRIBUTOR` or `NONE` there.
 */
export const isTrusted = (association: string | undefined, repository: PullRequestEvent['repository']): boolean =>
  repository.private === true || OF_THE_REPOSITORY.has(association ?? '');

/**
 * A pull request of someone outside the repository: its branch is not in the repository and its author is not trusted. A
 * branch in the repository itself takes write access, or membership of its organisation.
 */
export function isFromOutside({ pull_request: pr, repository }: PullRequestEvent): boolean {
  return pr.head.repo?.full_name !== repository.full_name && !isTrusted(pr.author_association, repository);
}
