'use client';

import { routes } from '../lib/routes';
import { PageTabs } from './page-tabs';
import { ShellHeader } from './shell-header';

/** The header the Archive and the Trash share: its title, and the way to the other of the two. */
export function KeptIssuesHeader({ workspace, page }: { workspace: string; page: 'archive' | 'trash' }) {
  return (
    <ShellHeader
      title="Archive"
      pages={
        <PageTabs
          label="Archive"
          current={page}
          tabs={[
            { id: 'archive', label: 'Archived', href: routes.archive(workspace) },
            { id: 'trash', label: 'Trash', href: routes.trash(workspace) },
          ]}
        />
      }
    />
  );
}
