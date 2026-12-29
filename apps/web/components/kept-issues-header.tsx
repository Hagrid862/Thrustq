'use client';

import Link from 'next/link';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { ShellHeader } from './shell-header';

/** The header the Archive and the Trash share: its title, and the way to the other of the two. */
export function KeptIssuesHeader({ workspace, page }: { workspace: string; page: 'archive' | 'trash' }) {
  const pages = [
    { id: 'archive', name: 'Archived', href: routes.archive(workspace) },
    { id: 'trash', name: 'Trash', href: routes.trash(workspace) },
  ] as const;
  return (
    <ShellHeader
      title="Archive"
      // The two pages of the thing in the title, drawn like a project's "Issues | Overview".
      pages={
        <nav aria-label="Archive" className="flex shrink-0 items-center gap-0.5">
          {pages.map(({ id, name, href }) => (
            <Link
              key={id}
              href={href}
              aria-current={id === page ? 'page' : undefined}
              className={cx(
                'touch-target rounded-md px-2 py-1 text-body-medium outline-offset-2 motion-state',
                id === page
                  ? 'bg-surface-selected text-text-primary'
                  : 'text-text-tertiary hover:bg-surface-hover hover:text-text-secondary',
              )}
            >
              {name}
            </Link>
          ))}
        </nav>
      }
    />
  );
}
