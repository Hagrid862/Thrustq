'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { isSettingsPath, rememberAppPage } from '../lib/settings/return';

/** Notes the last page outside the settings, with its filters, so that "Back to app" returns there. Draws nothing. */
export function RememberAppPage({ workspace }: { workspace: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    if (!isSettingsPath(pathname, workspace)) rememberAppPage(workspace, search ? `${pathname}?${search}` : pathname);
  }, [pathname, search, workspace]);
  return null;
}
