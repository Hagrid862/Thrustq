'use client';

import { useEffect } from 'react';
import { ErrorPage } from './error-page';

/**
 * "Something went wrong": the app error that replaces the whole window. Used by `app/error.tsx` and
 * `app/global-error.tsx`. Reload starts the app again; queued changes stay in the local queue.
 */
export function AppError() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Something went wrong';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-bg">
      <ErrorPage kind="app-error" onReload={() => window.location.reload()} />
    </main>
  );
}
