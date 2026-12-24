'use client';

import { type ComponentProps, useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { InviteDialog } from './invite-dialog';

type Invite = typeof InviteDialog;

let loaded: Invite | undefined;
let loading: Promise<void> | undefined;

/** Fetches the dialog. Safe to call again, and a load that failed is tried anew. */
function loadInviteDialog(): Promise<void> {
  loading ??= import('./invite-dialog').then(
    (module) => {
      loaded = module.InviteDialog;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * `InviteDialog`, loaded when it is first opened: it is in no page's first load (bundle budget). Inviting needs a
 * connection anyway. A load that fails closes it again and says so, so the next try starts over.
 */
export function LazyInviteDialog(props: ComponentProps<Invite>) {
  const [Loaded, setLoaded] = useState(() => loaded);
  const { open, onOpenChange } = props;

  useEffect(() => {
    if (!open || Loaded) return;
    let stopped = false;
    loadInviteDialog().then(
      () => {
        if (!stopped) setLoaded(() => loaded);
      },
      (error: unknown) => {
        if (stopped) return;
        // Offline is expected. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
        toast('Couldn’t open the invite dialog. Try again.');
        onOpenChange(false);
      },
    );
    return () => {
      stopped = true;
    };
  }, [open, Loaded, onOpenChange]);

  return Loaded ? <Loaded {...props} /> : null;
}
