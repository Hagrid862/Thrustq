'use client';

import { IconTemplate, IconTrash } from '@tabler/icons-react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { selectDocumentGroups, selectDocumentPlaces } from '../lib/document/documents';
import { useQuery, useStorePartial, useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useArrivals } from '../lib/writing-motion';
import { Button } from './button';
import { CountPill } from './count-pill';
import { DocumentPlaceIcon } from './document-place-icon';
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

/** On a phone a header button is its icon alone, round like the others; its name stays. */
const phoneRound = 'max-md:aspect-square max-md:px-0';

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
  const partial = useStorePartial();
  const arrival = useArrivals(!ready || partial ? null : groups.map((group) => group.key));

  return (
    <>
      <ShellHeader
        title={teamName ? `${teamName} documents` : 'Documents'}
        actions={
          <>
            <Button
              size="small"
              icon={IconTemplate}
              aria-haspopup="dialog"
              className={phoneRound}
              onClick={() => setDialog('templates')}
            >
              <span className="max-md:sr-only">Templates</span>
            </Button>
            <Button
              size="small"
              icon={IconTrash}
              aria-haspopup="dialog"
              className={phoneRound}
              onClick={() => setDialog('trash')}
            >
              <span className="max-md:sr-only">Deleted</span>
            </Button>
            <NewDocumentButton workspace={workspace} places={places} />
          </>
        }
      />
      <ShellContent width="page">
        {!ready ? (
          <SkeletonList />
        ) : groups.length === 0 ? (
          <EmptyState kind="documents" />
        ) : (
          // The rows' text starts where the header's does.
          <div className="flex flex-col gap-1 [--rows-inset:var(--space-16)]">
            {groups.map((group) => (
              <section key={group.key} aria-label={group.name} className={cx('flex flex-col', arrival(group.key))}>
                <h2 className="m-0 flex h-8 items-center gap-2 rounded-lg bg-surface-group-header pr-3 pl-4 max-md:h-11">
                  <DocumentPlaceIcon place={group} />
                  <span className="min-w-0 truncate text-body-medium font-semibold text-text-primary">
                    {group.name}
                  </span>{' '}
                  <CountPill>{group.nodes.length}</CountPill>
                  {group.archived && <span className="ml-auto shrink-0 text-small text-text-tertiary">Archived</span>}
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
