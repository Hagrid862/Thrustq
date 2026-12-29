'use client';

import type { ReactNode } from 'react';
import { useLocalCopyProblem } from '../lib/sync/provider';
import { useDocumentTitle } from '../lib/use-document-title';
import { ErrorPage } from './error-page';
import { StandalonePage } from './standalone-page';

const titles = {
  unavailable: "Can't open your local copy",
  deleted: 'Local copy removed',
  updated: 'Thrustq was updated',
} as const;

function Notice({ problem, onRetry }: { problem: keyof typeof titles; onRetry: () => void }) {
  useDocumentTitle(titles[problem]);
  return (
    <StandalonePage role="alert">
      {problem === 'unavailable' ? (
        <ErrorPage framed kind="copy-unavailable" onRetry={onRetry} />
      ) : (
        <ErrorPage
          framed
          kind={problem === 'deleted' ? 'copy-deleted' : 'app-updated'}
          onReload={() => window.location.reload()}
        />
      )}
    </StandalonePage>
  );
}

/**
 * The pages of a workspace, or in their place why there is no local copy for them to show (#580): without it they
 * would draw loading skeletons for ever. Replaces the whole window, as the app error does.
 */
export function LocalCopyGate({ children }: { children: ReactNode }) {
  const { problem, retry } = useLocalCopyProblem();
  return problem ? <Notice problem={problem} onRetry={retry} /> : children;
}
