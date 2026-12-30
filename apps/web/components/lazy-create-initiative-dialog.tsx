'use client';

import { useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { CreateInitiativeDialog, CreateInitiativeDialogProps } from './create-initiative-dialog';

type Loaded = typeof CreateInitiativeDialog;

let loaded: Loaded | undefined;
let loading: Promise<void> | undefined;

/** Fetches the dialog. Safe to call again, and a load that failed is tried anew. */
function load(): Promise<void> {
  loading ??= import('./create-initiative-dialog').then(
    (module) => {
      loaded = module.CreateInitiativeDialog;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * `CreateInitiativeDialog`, loaded when it is first opened: it is in no page's first load (bundle budget). A load that
 * fails closes it again and says so.
 */
export function LazyCreateInitiativeDialog(props: CreateInitiativeDialogProps) {
  const [Dialog, setDialog] = useState(() => loaded);
  const { open, onOpenChange } = props;

  useEffect(() => {
    if (!open || Dialog) return;
    let stopped = false;
    load().then(
      () => {
        if (!stopped) setDialog(() => loaded);
      },
      (error: unknown) => {
        if (stopped) return;
        // Offline is expected. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
        toast('Couldn’t open the form. Try again.');
        onOpenChange(false);
      },
    );
    return () => {
      stopped = true;
    };
  }, [open, Dialog, onOpenChange]);

  return Dialog ? <Dialog {...props} /> : null;
}
