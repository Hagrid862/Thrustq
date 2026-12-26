'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { isSettingsPath } from '../lib/settings/pages';
import { rememberAppPage } from '../lib/settings/return';

/** Notes the last page outside Settings, with its filters, so "Back to app" returns there. Draws nothing. */
export function RememberAppPage({ workspace }: { workspace: string }) {
  const pathname = usePathname();
  const search = useSearchParams()?.toString();
  useEffect(() => {
    if (pathname && !isSettingsPath(pathname, workspace))
      rememberAppPage(workspace, search ? `${pathname}?${search}` : pathname);
  }, [pathname, search, workspace]);
  return null;
}
