'use client';

import { type ComponentType, useEffect, useRef, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';

// A dialog that is in no page's first load (bundle budget, docs/guides/performance.md): its code comes with an
// `import()`.

type Options = {
  /** Said when the dialog is asked for and can't be fetched. */
  failed: string;
  /**
   * Fetch it as soon as its opener is drawn, not when it is first opened: it opens at once then, and the shell worker
   * has it for offline.
   */
  ahead?: boolean;
};

/** One dialog's code, fetched once for all who open it. Make it outside of components. */
export function lazyDialog<Dialog extends ComponentType<never>>(
  fetchDialog: () => Promise<Dialog>,
  { failed, ahead = false }: Options,
) {
  let loaded: Dialog | undefined;
  let loading: Promise<void> | undefined;
  return {
    failed,
    ahead,
    loaded: () => loaded,
    /** Safe to call again, and a load that failed is tried anew. */
    load: () => {
      loading ??= fetchDialog().then(
        (dialog) => {
          loaded = dialog;
        },
        (error: unknown) => {
          loading = undefined;
          throw error;
        },
      );
      return loading;
    },
  };
}

/**
 * The dialog's component, `undefined` until it is fetched. A load that fails while the dialog is wanted closes it again
 * and says so, so the next try starts over.
 */
export function useLazyDialog<Dialog extends ComponentType<never>>(
  dialog: ReturnType<typeof lazyDialog<Dialog>>,
  open: boolean,
  onOpenChange: (open: boolean) => void,
): Dialog | undefined {
  const [Loaded, setLoaded] = useState(dialog.loaded);
  // The latest one: an opener may pass a new function with every draw, which must not start another try.
  const close = useRef(onOpenChange);
  close.current = onOpenChange;

  useEffect(() => {
    if (Loaded || (!open && !dialog.ahead)) return;
    let stopped = false;
    const attempt = () => {
      dialog.load().then(
        () => {
          if (!stopped) setLoaded(dialog.loaded);
        },
        (error: unknown) => {
          if (stopped) return;
          // Offline is expected. Anything else is worth knowing.
          if (navigator.onLine) safeReportError(error);
          if (!open) return;
          toast(dialog.failed);
          close.current(false);
        },
      );
    };
    // Fetched ahead and missed: the connection coming back tries again.
    window.addEventListener('online', attempt);
    attempt();
    return () => {
      stopped = true;
      window.removeEventListener('online', attempt);
    };
  }, [dialog, open, Loaded]);

  return Loaded;
}
