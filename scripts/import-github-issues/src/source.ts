import { type PlannedIssue as CoreIssue, type ImportSource, labelColor } from '../../import-core/src/index.ts';
import type { GhData } from './github.ts';
import {
  buildPlan,
  commentBody,
  commentLine,
  headerRepo,
  type Mapping,
  type PlannedIssue,
  parseHeader,
  repoOfIssueUrl,
} from './plan.ts';

// The GitHub side of the shared importer core (`scripts/import-core`): what GitHub gave, in the shape the core takes.

/** `gh-import-…` keys: kept as they were before the core, so a run after this change finds the writes of an earlier one. */
export const KEY_PREFIX = 'gh-import';

export const repoUrlOf = (repo: string): string => `https://github.com/${repo}`;

export interface GithubCounts {
  readonly issues: number;
  readonly open: number;
  readonly completed: number;
  readonly notPlanned: number;
  readonly pullRequests: number;
  readonly comments: number;
}

export function countGithub({ issues, comments, pullRequests }: GhData): GithubCounts {
  const closed = issues.filter((issue) => issue.state === 'closed');
  const notPlanned = (issue: { stateReason: string | null }) =>
    issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate';
  return {
    issues: issues.length,
    open: issues.length - closed.length,
    completed: closed.filter((issue) => !notPlanned(issue)).length,
    notPlanned: closed.filter(notPlanned).length,
    pullRequests,
    comments: comments.length,
  };
}

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

const toCoreIssue = (planned: PlannedIssue): CoreIssue => {
  const colors = new Map(planned.source.labels.map((label) => [label.name, label.color]));
  return {
    ref: String(planned.number),
    title: planned.title,
    description: planned.description,
    status: planned.status,
    labels: planned.labels.map((name) => ({ name, color: labelColor(colors.get(name) ?? '') })),
    parentRef: planned.parentNumber === null ? null : String(planned.parentNumber),
    projectKey: planned.projectLabel,
    comments: planned.comments.map((comment) => ({
      id: String(comment.id),
      label: comment.url,
      body: commentBody(comment),
      marker: commentLine(comment),
    })),
    sampleNote: planned.source.parentNumber === null ? '' : `, GitHub parent #${planned.source.parentNumber}`,
  };
};

/**
 * `owner/name` as GitHub writes it, when `typed` is it in another letter case. GitHub does not tell them apart, but the
 * scope of the keys and the header of a description do: without this, `--repo` typed another way would import again.
 */
function canonicalRepo(typed: string, data: GhData): string {
  const written = repoOfIssueUrl(data.issues[0]?.url ?? '');
  return written !== null && written.toLowerCase() === typed.toLowerCase() ? written : typed;
}

/** The GitHub issues of `typed` (`owner/name`) as an `ImportSource`. */
export function githubSource(typed: string, data: GhData, mapping: Mapping): ImportSource {
  const repo = canonicalRepo(typed, data);
  const repoUrl = repoUrlOf(repo);
  const plan = buildPlan(repoUrl, data.issues, data.comments, mapping);
  const counts = countGithub(data);
  return {
    name: 'GitHub',
    keyPrefix: KEY_PREFIX,
    scope: repo,
    summary: `GitHub: ${plural(counts.issues, 'issue')} (${counts.open} open, ${counts.completed} closed as completed, ${counts.notPlanned} closed as not planned), ${plural(counts.comments, 'comment')}; ${plural(counts.pullRequests, 'pull request')} left out`,
    issues: plan.issues.map(toCoreIssue),
    droppedLinks: plan.droppedLinks.map(String),
    labelOf: (ref) => `#${ref}`,
    refOfHeader: (description) => {
      const number = parseHeader(description, repoUrl);
      return number === null ? null : String(number);
    },
    // A run from before `canonicalRepo` made its keys of the repository as typed, and wrote the header the same way.
    scopeOfHeader: headerRepo,
  };
}
