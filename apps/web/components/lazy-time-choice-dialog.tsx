'use client';

import { useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { TimeChoiceDialog, TimeChoiceDialogProps } from './time-choice-dialog';

let loaded: typeof TimeChoiceDialog | undefined;
let loading: Promise<void> | undefined;

/** Fetches the dialog. Safe to call again, and a load that failed is tried anew. */
function load(): Promise<void> {
  loading ??= import('./time-choice-dialog').then(
    (module) => {
      loaded = module.TimeChoiceDialog;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** `TimeChoiceDialog`, loaded when it is first opened: it is in no page's first load (bundle budget). */
export function LazyTimeChoiceDialog(props: TimeChoiceDialogProps) {
  const [Loaded, setLoaded] = useState(() => loaded);
  const { open, onClose } = props;

  useEffect(() => {
    if (!open || Loaded) return;
    let stopped = false;
    load().then(
      () => {
        if (!stopped) setLoaded(() => loaded);
      },
      (error: unknown) => {
        if (stopped) return;
        // Offline is expected. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
        toast('Couldn’t open the dialog. Try again.');
        onClose();
      },
    );
    return () => {
      stopped = true;
    };
  }, [open, Loaded, onClose]);

  return Loaded ? <Loaded {...props} /> : null;
}
