'use client';

import {
  IconGitCommit,
  IconGitMerge,
  IconGitPullRequest,
  IconGitPullRequestClosed,
  IconGitPullRequestDraft,
} from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useId, useMemo } from 'react';
import { cx } from '../lib/cx';
import { useQuery } from '../lib/store';
import { Appear, Fold } from './appear';
import { CountPill } from './count-pill';
import { FoldList } from './fold-list';
import { Icon } from './icon';
import { BlockHeader } from './issue-block';

type Link = SyncRow<'issue_git_link'>;

const STATE_NAMES: Record<Link['state'], string> = {
  draft: 'Draft',
  open: 'Open',
  in_review: 'In review',
  merged: 'Merged',
  closed: 'Closed',
  pushed: 'Pushed',
};

/** What a link does to the issue, where it isn't the usual "merging finishes it". */
const RELATION_NAMES: Partial<Record<Link['relation'], string>> = {
  contributes: 'Part of',
  related: 'Related',
};

function iconOf(link: Link) {
  if (link.kind === 'commit') return IconGitCommit;
  if (link.state === 'merged') return IconGitMerge;
  if (link.state === 'closed') return IconGitPullRequestClosed;
  return link.state === 'draft' ? IconGitPullRequestDraft : IconGitPullRequest;
}

/** `repo#12` for a pull request, `repo!12` for a GitLab merge request, `repo@1a2b3c4` for a commit. */
const reference = (link: Link) => {
  if (link.number === null) return `${link.repository}@${link.sha?.slice(0, 7) ?? ''}`;
  return `${link.repository}${link.url.includes('/-/merge_requests/') ? '!' : '#'}${link.number}`;
};

/**
 * The pull requests and commits of the issue (#693), from the local copy, so they read offline: the state, the title as a
 * link to GitHub or GitLab, where it is and who made it. Pull requests first. With none there is no section.
 */
export function IssueGitLinks({ issueId }: { issueId: string }) {
  const headingId = useId();
  const links = useQuery(`git-links:${issueId}`, (query) =>
    query.ids('gitLinksByIssue', issueId).flatMap((id) => query.row('issue_git_link', id) ?? []),
  );
  const ordered = useMemo(
    () => [...links].sort((a, b) => Number(a.kind === 'commit') - Number(b.kind === 'commit')),
    [links],
  );

  return (
    <Appear>
      {links.length > 0 && (
        <div className="motion-fold motion-fold-bleed">
          <div className="pt-4">
            <section aria-labelledby={headingId} className="flex flex-col">
              <BlockHeader
                id={headingId}
                title="Pull requests and commits"
                count={<CountPill>{links.length}</CountPill>}
              />
              <FoldList items={ordered} keyOf={(link) => link.id}>
                {(link) => (
                  <div className="pt-0.5">
                    <GitLinkRow link={link} />
                  </div>
                )}
              </FoldList>
            </section>
          </div>
        </div>
      )}
    </Appear>
  );
}

/** What the checks and reviews of a pull request say (the GitHub App reads them), in words and colour. */
const CHECKS = {
  pending: { text: 'Checks running', tone: 'text-text-secondary' },
  success: { text: 'Checks passed', tone: 'text-success-text' },
  failure: { text: 'Checks failed', tone: 'text-danger-text' },
};
const REVIEWS = {
  approved: { text: 'Approved', tone: 'text-success-text' },
  changes_requested: { text: 'Changes requested', tone: 'text-danger-text' },
};

function GitLinkRow({ link }: { link: Link }) {
  // Once it is merged or closed they say nothing anyone can act on.
  const live = link.state !== 'merged' && link.state !== 'closed';
  const review = live && link.review ? REVIEWS[link.review] : null;
  const checks = live && link.checks ? CHECKS[link.checks] : null;
  const relation = RELATION_NAMES[link.relation];
  const details = [relation, reference(link), link.author].filter(Boolean).join(' · ');
  // The server takes only web addresses; a row is still not trusted to be one.
  const href = /^https?:\/\//i.test(link.url) ? link.url : undefined;
  return (
    <div className="flex min-h-menu-item items-center gap-2 px-2 py-1">
      <Icon
        as={iconOf(link)}
        size={16}
        className={cx('shrink-0', link.state === 'merged' ? 'text-accent-text' : 'text-text-secondary')}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          // The title is cut inside the link: cutting the link itself would cut its touch target too.
          className="touch-target block rounded-xs text-body text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
        >
          <span className="block truncate">{link.title}</span>
        </a>
        <span className="truncate text-small text-text-tertiary">{details}</span>
        <Fold>
          {review || checks ? (
            <span className="flex flex-wrap gap-x-3 text-small">
              {review && <span className={review.tone}>{review.text}</span>}
              {checks && <span className={checks.tone}>{checks.text}</span>}
            </span>
          ) : null}
        </Fold>
      </div>
      <span className="inline-flex h-6 shrink-0 items-center rounded-control border border-border-strong px-2.5 text-small text-text-secondary">
        {STATE_NAMES[link.state]}
      </span>
    </div>
  );
}
