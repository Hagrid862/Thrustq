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
      actions={
        <nav aria-label="Archive">
          <ul className="flex items-center gap-4 text-body">
            {pages.map(({ id, name, href }) => (
              <li key={id}>
                <Link
                  href={href}
                  aria-current={id === page ? 'page' : undefined}
                  className={cx(
                    'rounded-6 px-8 py-4 hover:bg-surface-hover max-md:py-12',
                    id === page ? 'bg-surface-selected text-text-primary' : 'text-text-secondary',
                  )}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      }
    />
  );
}
