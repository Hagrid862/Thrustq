'use client';

import dynamic from 'next/dynamic';
import { selectDocument } from '../lib/document/documents';
import { projectViewState } from '../lib/project/view-state';
import { useQuery, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';

function Loading() {
  return (
    <>
      <ShellHeader />
      <ShellContent width="text">
        <SkeletonList />
      </ShellContent>
    </>
  );
}

const DocumentBody = dynamic(() => import('./document-body').then((module) => module.DocumentBody), {
  ssr: false,
  loading: Loading,
});

/**
 * One document (#710): its title and Markdown text, the documents under it and its comments, all from the local copy,
 * so it is read and written offline too. One that isn't in the copy, or that the person can't see, is Not found once
 * the copy has had its first pull.
 */
export function DocumentView({ workspace, documentId }: { workspace: string; documentId: string }) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId ?? '';
  const document = useQuery(`document:${userId}:${documentId}`, (query) => selectDocument(query, userId, documentId));
  const { kind } = projectViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    projectFound: document !== undefined,
    sync,
    issueCount: 0,
  });

  if (document) return <DocumentBody key={document.id} workspace={workspace} document={document} />;
  if (kind === 'not-found') return <ShellNotFound />;
  return <Loading />;
}
