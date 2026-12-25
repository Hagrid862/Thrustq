'use client';

import Link from 'next/link';
import { routes } from '../lib/routes';
import { ShellHeader } from './shell-header';
import { tabLink, tabTrack } from './tabs';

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
          <ul className={tabTrack}>
            {pages.map(({ id, name, href }) => (
              <li key={id} className="flex">
                <Link href={href} aria-current={id === page ? 'page' : undefined} className={tabLink(id === page)}>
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
