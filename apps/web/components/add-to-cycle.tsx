'use client';

import { IconPlaylistAdd } from '@tabler/icons-react';
import { cycleLabel, type SyncRow } from '@thrustq/shared';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { AddToCycleDialog } from './add-to-cycle-dialog';
import { useRegisterCommands } from './command-menu-provider';

/**
 * "Add issues" of a cycle page: `open` shows the dialog and `dialog` is what to render for it, and it is listed in the
 * command menu. `cycle` is left out where nothing can be added (no cycle, one that is over, cycles turned off): then
 * `open` is left out too. The dialog is fetched on the first use and is not part of the page's first load (#609).
 */
export function useAddToCycle(cycle: SyncRow<'cycle'> | undefined): { open?: () => void; dialog: ReactNode } {
  const [Loaded, setLoaded] = useState<typeof AddToCycleDialog | null>(null);
  const [shown, setShown] = useState(false);
  const available = cycle !== undefined;

  const show = useCallback(() => {
    import('./add-to-cycle-dialog').then(
      (module) => {
        setLoaded(() => module.AddToCycleDialog);
        setShown(true);
      },
      (error: unknown) => {
        if (navigator.onLine) safeReportError(error);
        toast('The issues couldn’t be listed. Try again.');
      },
    );
  }, []);

  const label = cycle && cycleLabel(cycle);
  const source = useMemo<CommandSource | null>(
    () =>
      label === undefined
        ? null
        : {
            id: 'cycle-page',
            commands: [
              {
                id: 'cycle-page:add-issues',
                title: `Add issues to ${label}…`,
                group: 'actions',
                icon: IconPlaylistAdd,
                keywords: ['sprint'],
                run: (menu) => {
                  menu.close();
                  menu.afterClose(show);
                },
              },
            ],
          },
    [label, show],
  );
  useRegisterCommands(source);

  return {
    open: available ? show : undefined,
    dialog: Loaded && cycle ? <Loaded cycle={cycle} open={shown} onOpenChange={setShown} /> : null,
  };
}
