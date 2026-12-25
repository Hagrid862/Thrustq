'use client';

import { useId } from 'react';
import { selectDocumentPlaces, selectPlaceDocuments } from '../lib/document/documents';
import { useQuery } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { DocumentRows } from './document-rows';
import { NewDocumentButton } from './new-document-button';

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
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-8">
      <div className="flex items-center justify-between gap-8">
        <h2 id={heading} className="text-section text-text-primary">
          Documents
        </h2>
        <NewDocumentButton workspace={workspace} places={places} variant="secondary" />
      </div>
      {nodes.length === 0 ? (
        <p className="m-0 text-body text-text-tertiary">No documents yet.</p>
      ) : (
        <div className="-mx-16">
          <DocumentRows workspace={workspace} nodes={nodes} label="Project documents" />
        </div>
      )}
    </section>
  );
}
