'use client';

import { cx } from '../lib/cx';
import { useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { useSidebar } from './sidebar-provider';
import { SyncIndicator } from './sync-indicator';

/**
 * The sync indicator in the header card (#441, F17, layout.md "Header contents") for every width at which the
 * sidebar's own line is out of sight: the sidebar collapsed, and below 1024 px, where the sidebar is an overlay or a
 * drawer. From 1024 px with the sidebar open the sidebar footer shows it, so this one is hidden by CSS: the server
 * renders the right one from the remembered collapse, and nothing changes on hydration.
 *
 * Calm, like the sidebar line: nothing when everything is synced, the same texts otherwise, no live region
 * (`SyncAnnouncer` speaks once, wherever the sidebar is). Below 768 px it is the icon alone, the words kept for screen
 * readers. A stopped or refused sync is not drawn here: its words have no room in a header (`ShellSyncNotice`). Renders nothing
 * outside `SidebarProvider`, like `SidebarToggle`.
 */
export function ShellSyncIndicator() {
  const sidebar = useSidebar();
  const { state, stopped } = useSyncStatus();
  const refused = useRefusedChange();
  if (!sidebar || state === 'idle' || needsReload(stopped) || refused) return null;
  return <SyncIndicator state={state} compact className={cx('shrink-0', !sidebar.collapsed && 'lg:hidden')} />;
}

/**
 * "Sync stopped. Reload the page." (#671) or the refused change's line (#678) where the sidebar is out of sight: a line of its own under the header, at
 * every width, so the header keeps its room for the title and the actions.
 */
export function ShellSyncNotice({ className }: { className?: string }) {
  const sidebar = useSidebar();
  const { stopped } = useSyncStatus();
  const refused = useRefusedChange();
  if (!sidebar || !(needsReload(stopped) || refused)) return null;
  return (
    <SyncIndicator
      state="error"
      stopped={needsReload(stopped)}
      refused={refused}
      className={cx(className, !sidebar.collapsed && 'lg:hidden')}
    />
  );
}
