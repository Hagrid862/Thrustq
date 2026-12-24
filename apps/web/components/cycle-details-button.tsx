'use client';

import { IconChartLine } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { CycleDetailsDialog } from './cycle-details-dialog';
import { IconButton } from './icon-button';

/**
 * Opens "Cycle details" from a cycle page's header. The dialog, with its chart and editor, is fetched on the first
 * click and is not part of the page's first load (#609).
 */
export function CycleDetailsButton({ cycle }: { cycle: SyncRow<'cycle'> }) {
  const [Loaded, setLoaded] = useState<typeof CycleDetailsDialog | null>(null);
  const [open, setOpen] = useState(false);

  const show = () => {
    import('./cycle-details-dialog').then(
      (module) => {
        setLoaded(() => module.CycleDetailsDialog);
        setOpen(true);
      },
      (error: unknown) => {
        if (navigator.onLine) safeReportError(error);
        toast('The cycle details couldn’t be loaded. Try again.');
      },
    );
  };

  return (
    <>
      <IconButton
        icon={IconChartLine}
        label="Cycle details"
        aria-haspopup="dialog"
        className="max-md:size-44"
        onClick={show}
      />
      {Loaded && <Loaded cycle={cycle} open={open} onOpenChange={setOpen} />}
    </>
  );
}
