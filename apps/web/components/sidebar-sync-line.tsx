'use client';

import { Presence, useSidebar as useLurtSidebar } from '@lurtia/lurt';
import { useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { SyncIndicator } from './sync-indicator';

/** The sync line at the bottom of the sidebar, folded away while the sidebar shows icons only: the header card has it then. */
export function SidebarSyncLine() {
  const { collapsed } = useLurtSidebar();
  const sync = useSyncStatus();
  const refused = useRefusedChange();
  return (
    <Presence present={!collapsed}>
      <div className="mt-auto shrink-0 motion-fold">
        <div>
          <SyncIndicator state={sync.state} stopped={needsReload(sync.stopped)} refused={refused} />
        </div>
      </div>
    </Presence>
  );
}
