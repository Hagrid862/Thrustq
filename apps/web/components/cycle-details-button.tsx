'use client';

import { IconChartLine } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import { Button } from './button';
import type { CycleDetailsDialog } from './cycle-details-dialog';

/**
 * Opens "Cycle details" from a cycle page's summary. The dialog, with its chart and editor, is fetched on the first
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
      <Button
        icon={IconChartLine}
        className="max-md:h-36 max-md:px-12"
        aria-label="Cycle details"
        aria-haspopup="dialog"
        onClick={show}
      >
        Details
      </Button>
      {Loaded && <Loaded cycle={cycle} open={open} onOpenChange={setOpen} />}
    </>
  );
}
