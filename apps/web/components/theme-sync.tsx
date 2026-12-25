'use client';

import { useEffect } from 'react';
import { applyTheme, readThemeChoice } from '../lib/theme';

/**
 * Keeps the open page on the chosen theme: one changed in another tab or window is applied when this one is looked at or
 * focused again, and so is the choice on a page the shell worker kept from before it (`lib/offline/worker.ts`). Renders nothing.
 */
export function ThemeSync() {
  useEffect(() => {
    const apply = () => applyTheme(readThemeChoice());
    apply();
    document.addEventListener('visibilitychange', apply);
    // A window beside this one never hides it: there, focus is what says the person is back.
    window.addEventListener('focus', apply);
    return () => {
      document.removeEventListener('visibilitychange', apply);
      window.removeEventListener('focus', apply);
    };
  }, []);
  return null;
}
