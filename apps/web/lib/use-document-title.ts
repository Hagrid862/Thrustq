'use client';

import { useEffect } from 'react';

/**
 * Names the document while mounted. Next renders the route's own `<title>` again after a client update, so setting
 * the title once does not stick: this sets it again whenever `<head>` changes.
 */
export function useDocumentTitle(text: string) {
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
