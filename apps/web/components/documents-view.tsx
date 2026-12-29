'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { selectDocumentGroups, selectDocumentPlaces } from '../lib/document/documents';
import { useQuery, useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Button } from './button';
import { DocumentRows } from './document-rows';
import { EmptyState } from './empty-state';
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
 * one team's and its projects'. The deleted ones are behind "Deleted".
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
        title={teamName ? `${teamName} documents` : 'Documents'}
        actions={
          <>
            <Button
              variant="text"
              size="small"
              aria-haspopup="dialog"
              // With the icon-only "New document" this keeps the title whole on a 360 px phone.
              className="max-md:px-0.5!"
              onClick={() => setDialog('templates')}
            >
              Templates
            </Button>
            <Button
              variant="text"
              size="small"
              aria-haspopup="dialog"
              // With the icon-only "New document" this keeps the title whole on a 360 px phone.
              className="max-md:px-0.5!"
              onClick={() => setDialog('trash')}
            >
              Deleted
            </Button>
            <NewDocumentButton workspace={workspace} places={places} />
          </>
        }
      />
      <ShellContent>
        {!ready ? (
          <SkeletonList />
        ) : groups.length === 0 ? (
          <EmptyState kind="documents" />
        ) : (
          <div className="flex flex-col gap-4 p-2">
            {groups.map((group) => (
              <section key={group.key} aria-label={group.name} className="flex flex-col">
                <h2 className="flex min-h-8 items-center px-2 text-body-medium text-text-primary">
                  {group.name}
                  {group.archived && <span className="ml-2 text-small text-text-tertiary">Archived</span>}
                </h2>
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
