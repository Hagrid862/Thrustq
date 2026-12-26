'use client';

import {
  IconGitCommit,
  IconGitMerge,
  IconGitPullRequest,
  IconGitPullRequestClosed,
  IconGitPullRequestDraft,
} from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { useQuery } from '../lib/store';
import { Icon } from './icon';
import { sectionHeading } from './section-heading';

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
  if (links.length === 0) return null;
  const ordered = [...links].sort((a, b) => Number(a.kind === 'commit') - Number(b.kind === 'commit'));

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className={cx(sectionHeading, 'px-8')}>
        Pull requests and commits
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {ordered.map((link) => (
          <GitLinkRow key={link.id} link={link} />
        ))}
      </ul>
    </section>
  );
}

function GitLinkRow({ link }: { link: Link }) {
  const relation = RELATION_NAMES[link.relation];
  const details = [relation, reference(link), link.author].filter(Boolean).join(' · ');
  // The server takes only web addresses; a row is still not trusted to be one.
  const href = /^https?:\/\//i.test(link.url) ? link.url : undefined;
  return (
    <li className="flex min-h-36 items-center gap-8 px-8 py-4">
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
          className="touch-target block rounded-4 text-body text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
        >
          <span className="block truncate">{link.title}</span>
        </a>
        <span className="truncate text-small text-text-tertiary">{details}</span>
      </div>
      <span className="shrink-0 text-small text-text-secondary">{STATE_NAMES[link.state]}</span>
    </li>
  );
}
