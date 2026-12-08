'use client';

import { useEffect } from 'react';
import { ErrorPage } from './error-page';

/**
 * Names the document while mounted. Next renders the route's own `<title>` again after an error, so
 * setting the title once does not stick: this sets it again whenever `<head>` changes.
 */
function useDocumentTitle(text: string) {
  useEffect(() => {
    const previous = document.title;
    const claim = () => {
      if (document.title !== text) document.title = text;
    };
    claim();
    const observer = new MutationObserver(claim);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      // A new page may have named itself already.
      if (document.title === text) document.title = previous;
    };
  }, [text]);
}

/**
 * "Something went wrong": the app error that replaces the whole window. Used by `app/error.tsx` and
 * `app/global-error.tsx`. Reload starts the app again; queued changes stay in the local queue.
 */
export function AppError() {
  useDocumentTitle('Something went wrong');

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-bg">
      <ErrorPage kind="app-error" onReload={() => window.location.reload()} />
    </main>
  );
}
