'use client';

import { IconDots, IconTemplate, IconTrash } from '@tabler/icons-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { selectDocumentGroups, selectDocumentPlaces } from '../lib/document/documents';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { DocumentRows } from './document-rows';
import { EmptyState } from './empty-state';
import { IconButton } from './icon-button';
import { listHeadClass } from './list-head';
import { DropdownMenu } from './menu';
import { NewDocumentButton } from './new-document-button';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

const DocumentTrashDialog = dynamic(() => import('./document-dialogs').then((module) => module.DocumentTrashDialog), {
  ssr: false,
});

const DocumentTemplatesDialog = dynamic(
  () => import('./document-templates').then((module) => module.DocumentTemplatesDialog),
  { ssr: false },
);

/**
 * The documents the person can see (#710), by place, each place's as a tree, read from the local copy. `?team=` shows
 * one team's and its projects'. Templates and the deleted ones are in the header's "…" menu.
 */
export function DocumentsView({ workspace }: { workspace: string }) {
  const teamId = useSearchParams().get('team') ?? undefined;
  const userId = useSyncIdentity()?.userId ?? '';
  const ready = useStoreStatus() === 'ready';
  const groups = useQuery(`document-groups:${userId}:${teamId}`, (query) =>
    selectDocumentGroups(query, userId, teamId),
  );
  const places = useQuery(`document-places:${userId}:${teamId}`, (query) =>
    selectDocumentPlaces(query, userId).filter(
      (place) =>
        teamId === undefined ||
        place.teamId === teamId ||
        (place.projectId !== null && query.row('project', place.projectId)?.team_id === teamId),
    ),
  );
  const teamName = useQuery(`document-team:${teamId}`, (query) =>
    teamId ? query.row('team', teamId)?.name : undefined,
  );
  const [dialog, setDialog] = useState<'trash' | 'templates' | null>(null);

  return (
    <>
      <ShellHeader
        title={
          teamId && teamName ? (
            // "Team / Documents", as the team's other pages: the team links to its list and shortens first.
            <span className="flex min-w-0 items-baseline">
              <Link
                href={routes.team(workspace, teamId)}
                className="-mx-4 -my-2 min-w-32 shrink-9999 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
              >
                {teamName}
              </Link>
              <span aria-hidden className="shrink-0 px-6 text-text-tertiary">
                /
              </span>
              <span className="min-w-0 truncate">Documents</span>
            </span>
          ) : (
            'Documents'
          )
        }
        actions={
          <>
            <DropdownMenu
              label="More for documents"
              align="end"
              items={[
                { id: 'templates', label: 'Templates…', icon: IconTemplate, onSelect: () => setDialog('templates') },
                { id: 'trash', label: 'Deleted documents…', icon: IconTrash, onSelect: () => setDialog('trash') },
              ]}
              trigger={<IconButton icon={IconDots} label="More for documents" className="touch-target" />}
            />
            <NewDocumentButton workspace={workspace} places={places} header />
          </>
        }
      />
      <ShellContent>
        {!ready ? (
          <SkeletonList />
        ) : groups.length === 0 ? (
          <EmptyState kind="documents" create={<NewDocumentButton workspace={workspace} places={places} />} />
        ) : (
          <div className="flex flex-col gap-16 p-8">
            {groups.map((group) => (
              <section key={group.key} aria-label={group.name} className="flex flex-col gap-2">
                <div className={cx(listHeadClass, 'flex items-center gap-12 rounded-8 px-16')}>
                  <h2 className="min-w-0 flex-1 truncate text-body-medium text-text-primary">
                    {group.name}
                    {group.archived && <span className="ml-8 text-small text-text-tertiary">Archived</span>}
                  </h2>
                  {/* Seen only: each row says it was edited. */}
                  <span aria-hidden>Edited</span>
                </div>
                <DocumentRows workspace={workspace} nodes={group.nodes} label={`${group.name} documents`} />
              </section>
            ))}
          </div>
        )}
      </ShellContent>
      {dialog === 'trash' && <DocumentTrashDialog onClose={() => setDialog(null)} />}
      {dialog === 'templates' && <DocumentTemplatesDialog onClose={() => setDialog(null)} />}
    </>
  );
}
