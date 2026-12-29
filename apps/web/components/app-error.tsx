'use client';

import { useDocumentTitle } from '../lib/use-document-title';
import { ErrorPage } from './error-page';
import { StandalonePage } from './standalone-page';

/**
 * "Something went wrong": the app error that replaces the whole window. Used by `app/error.tsx` and
 * `app/global-error.tsx`. Reload starts the app again; queued changes stay in the local queue.
 */
export function AppError() {
  useDocumentTitle('Something went wrong');

  return (
    <StandalonePage>
      <ErrorPage framed kind="app-error" onReload={() => window.location.reload()} />
    </StandalonePage>
  );
}
