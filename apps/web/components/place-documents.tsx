'use client';

import { IconFileText } from '@tabler/icons-react';
import { useId } from 'react';
import { selectDocumentPlaces, selectPlaceDocuments } from '../lib/document/documents';
import { useQuery } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { DocumentRows } from './document-rows';
import { EmptyBody } from './empty-state';
import { listCardClass } from './list-card';
import { NewDocumentButton } from './new-document-button';
import { sectionHeading } from './section-heading';

/** The documents of a project on its overview (#710), with the button that adds one. */
export function ProjectDocuments({ workspace, projectId }: { workspace: string; projectId: string }) {
  const heading = useId();
  const userId = useSyncIdentity()?.userId ?? '';
  const nodes = useQuery(`project-documents:${projectId}`, (query) =>
    selectPlaceDocuments(query, { teamId: null, projectId }),
  );
  const places = useQuery(`project-document-place:${userId}:${projectId}`, (query) =>
    selectDocumentPlaces(query, userId).filter((place) => place.projectId === projectId),
  );
  const add = <NewDocumentButton workspace={workspace} places={places} variant="secondary" size="small" />;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id={heading} className={sectionHeading}>
          Documents
        </h2>
        {nodes.length > 0 && add}
      </div>
      {nodes.length === 0 ? (
        <EmptyBody compact icon={IconFileText} sentence="No documents yet" hint="Specs and notes of this project.">
          {add}
        </EmptyBody>
      ) : (
        <div className={listCardClass}>
          <DocumentRows workspace={workspace} nodes={nodes} label="Project documents" />
        </div>
      )}
    </section>
  );
}
