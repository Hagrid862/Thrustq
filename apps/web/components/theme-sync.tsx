'use client';

import { useEffect } from 'react';
import { applyTheme, readThemeChoice } from '../lib/theme';

/**
 * Keeps the open page on the chosen theme: one changed in another tab is applied when this one is looked at again, and
 * so is the choice on a page the shell worker kept from before it (`lib/offline/worker.ts`). Renders nothing.
 */
export function ThemeSync() {
  useEffect(() => {
    const apply = () => applyTheme(readThemeChoice());
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, []);
  return null;
}
