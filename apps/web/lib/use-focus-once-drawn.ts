import { type RefObject, useCallback, useEffect, useState } from 'react';

/**
 * Gives the focus to a button a form replaced, once it is drawn again. Call the answer as the form closes: after a
 * server answer the next render has not happened yet, so the button isn't there to focus.
 */
export function useFocusOnceDrawn(ref: RefObject<HTMLElement | null>): () => void {
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    ref.current?.focus();
    setWanted(false);
  }, [wanted, ref]);
  return useCallback(() => setWanted(true), []);
}
