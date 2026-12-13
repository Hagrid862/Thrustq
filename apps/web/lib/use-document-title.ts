'use client';

import { useEffect } from 'react';

/**
 * Names the document while mounted. Next renders the route's own `<title>` again after a client update, so setting
 * the title once does not stick: this sets it again whenever `<head>` changes.
 *
 * It only claims the title while the address is the one it was mounted on. A navigation puts the next page's title in
 * `<head>` before this hook's cleanup runs, and that title is not ours to overwrite or to put the old one back over.
 */
export function useDocumentTitle(text: string) {
  useEffect(() => {
    const previous = document.title;
    const address = window.location.href;
    const here = () => window.location.href === address;
    const claim = () => {
      if (here() && document.title !== text) document.title = text;
    };
    claim();
    const observer = new MutationObserver(claim);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      // Unmounted on the same address (the page appeared after a sync): give the route's own title back.
      if (here() && document.title === text) document.title = previous;
    };
  }, [text]);
}
