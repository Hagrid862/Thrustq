'use client';

import { IconBrandGithub } from '@tabler/icons-react';
import { useQuery } from '../lib/store';
import { Appear } from './appear';
import { Icon } from './icon';

/**
 * The GitHub issue this issue is synced with (the GitHub App), from the local copy. It says whether comments written
 * here are sent there, so that nobody writes for one audience and reaches another. Nothing for an issue with none.
 */
export function IssueGithubLink({ issueId }: { issueId: string }) {
  const link = useQuery(`github-issue:${issueId}`, (query) => {
    const [id] = query.ids('githubByIssue', issueId);
    return id ? query.row('issue_github', id) : undefined;
  });
  // The server takes only web addresses; a row is still not trusted to be one.
  const href = link && /^https?:\/\//i.test(link.url) ? link.url : undefined;

  return (
    <Appear>
      {link && (
        <div className="motion-fold motion-fold-bleed">
          <div className="pt-4">
            <div className="flex min-h-menu-item items-center gap-2 rounded-md px-2 py-1">
              <Icon as={IconBrandGithub} size={16} className="shrink-0 text-text-secondary" />
              <div className="flex min-w-0 flex-1 flex-col">
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target block rounded-xs text-body text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
                >
                  <span className="block truncate">
                    Synced with {link.repository}#{link.number}
                  </span>
                </a>
                <span className="text-small text-text-tertiary">
                  {link.two_way
                    ? 'Title, description, status and comments are copied to GitHub.'
                    : 'Brought from GitHub. Nothing written here is sent back.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </Appear>
  );
}
