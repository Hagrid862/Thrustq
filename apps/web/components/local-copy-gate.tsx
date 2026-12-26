'use client';

import type { ReactNode } from 'react';
import { useLocalCopyProblem, useNoWorkspaceAccess } from '../lib/sync/provider';
import { useDocumentTitle } from '../lib/use-document-title';
import { ErrorPage } from './error-page';

const titles = {
  unavailable: "Can't open your local copy",
  deleted: 'Local copy removed',
  updated: 'Thrustq was updated',
} as const;

function Notice({ problem, onRetry }: { problem: keyof typeof titles; onRetry: () => void }) {
  useDocumentTitle(titles[problem]);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-bg" role="alert">
      {problem === 'unavailable' ? (
        <ErrorPage kind="copy-unavailable" onRetry={onRetry} />
      ) : (
        <ErrorPage
          kind={problem === 'deleted' ? 'copy-deleted' : 'app-updated'}
          onReload={() => window.location.reload()}
        />
      )}
    </main>
  );
}

/** Not found in place of the whole workspace: there is no sidebar to draw for one the person can't open. */
function NoWorkspace() {
  useDocumentTitle('Not found');
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-bg">
      <ErrorPage kind="not-found" />
    </main>
  );
}

/**
 * The pages of a workspace, or in their place why there is nothing for them to show: without it they would draw loading
 * skeletons for ever. Either there is no local copy (#580), or `/api/auth/me` answered that the person is not in the
 * workspace of the address, which reads the same as one that doesn't exist. A request that failed or an offline tab is
 * neither. Replaces the whole window, as the app error does.
 */
export function LocalCopyGate({ children }: { children: ReactNode }) {
  const { problem, retry } = useLocalCopyProblem();
  const noAccess = useNoWorkspaceAccess();
  if (problem) return <Notice problem={problem} onRetry={retry} />;
  return noAccess ? <NoWorkspace /> : children;
}
