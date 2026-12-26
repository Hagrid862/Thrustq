import { type RefObject, useCallback, useEffect, useState } from 'react';

/** A `Field` with an error, or a message of the form's own. */
const PROBLEM = '[data-invalid], [role="alert"]:not(:empty)';

/**
 * For a dialog whose fields scroll between a pinned title and footer: call the returned function when a submit is
 * refused, and the first problem under `root` is scrolled into view, so the submit never looks dead. It looks after the
 * render that draws the message.
 */
export function useShowProblem(root: RefObject<HTMLElement | null>): () => void {
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (refusals === 0) return;
    root.current?.querySelector(PROBLEM)?.scrollIntoView?.({ block: 'nearest' });
  }, [refusals, root]);
  return useCallback(() => setRefusals((count) => count + 1), []);
}
