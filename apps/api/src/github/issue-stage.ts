import { type GitAutomationEvent, type GitLinkRelation, type GitLinkState, gitAutomationEvents } from '@thrustq/shared';

// Where an issue stands by its pull requests (docs/guides/github.md, "Status automation"). With several pull requests
// the issue follows the one that is furthest behind, so it is done only when the last of them is merged.

const EVENT_OF_STATE: Partial<Record<GitLinkState, GitAutomationEvent>> = {
  draft: 'draft',
  open: 'open',
  in_review: 'review',
  merged: 'merged',
};

export interface StageLink {
  readonly relation: GitLinkRelation;
  readonly state: GitLinkState;
}

/**
 * The moment of the automation the issue is at, or null when its pull requests say nothing about it. `links` are the
 * issue's pull requests. A related one and one closed without a merge don't count. Once every other one is merged, the
 * issue is at `merged` only if one of them closes it: a `part of` pull request never finishes an issue.
 */
export function issueStage(links: readonly StageLink[]): GitAutomationEvent | null {
  const counted = links.filter((link) => link.relation !== 'related' && link.state !== 'closed');
  let lowest: GitAutomationEvent | null = null;
  for (const link of counted) {
    const event = EVENT_OF_STATE[link.state];
    if (!event) continue;
    if (lowest === null || gitAutomationEvents.indexOf(event) < gitAutomationEvents.indexOf(lowest)) lowest = event;
  }
  if (lowest === 'merged' && !counted.some((link) => link.relation === 'closes')) return null;
  return lowest;
}

/**
 * The pull requests that put the issue at `stage`: the ones whose branch says which rule applies. For `merged` these are
 * the closing ones, as a `part of` pull request never finishes an issue.
 */
export function linksAtStage<T extends StageLink>(links: readonly T[], stage: GitAutomationEvent): T[] {
  return links.filter(
    (link) =>
      EVENT_OF_STATE[link.state] === stage &&
      link.relation !== 'related' &&
      (stage !== 'merged' || link.relation === 'closes'),
  );
}

/** Whether a pull request of the issue is still to be merged. */
export function hasOpenPullRequest(links: readonly StageLink[]): boolean {
  return links.some((link) => link.relation !== 'related' && link.state !== 'closed' && link.state !== 'merged');
}
