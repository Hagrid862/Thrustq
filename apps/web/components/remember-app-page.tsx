'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { isSettingsPath, rememberAppPage } from '../lib/settings/return';
import { useSyncIdentity } from '../lib/sync/provider';

/** Notes the last page outside the settings, with its filters, so that "Back to app" returns there. Draws nothing. */
export function RememberAppPage({ workspace }: { workspace: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const userId = useSyncIdentity()?.userId;
  useEffect(() => {
    if (!userId || isSettingsPath(pathname, workspace)) return;
    rememberAppPage(userId, workspace, search ? `${pathname}?${search}` : pathname);
  }, [pathname, search, userId, workspace]);
  return null;
}
