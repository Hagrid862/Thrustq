'use client';

import { type ComponentProps, useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import type { ShortcutSheet } from './shortcut-sheet';

type Sheet = typeof ShortcutSheet;

/**
 * `ShortcutSheet`, fetched as soon as the page is up: it is not in a first load (#609), and the shell worker still has
 * it offline. A fetch that failed is tried again when the sheet is opened.
 */
export function LazyShortcutSheet(props: ComponentProps<Sheet>) {
  const [loaded, setLoaded] = useState<{ Sheet: Sheet }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: opening it is the moment to try again.
  useEffect(() => {
    if (loaded) return;
    import('./shortcut-sheet').then(
      (module) => setLoaded({ Sheet: module.ShortcutSheet }),
      (error: unknown) => {
        // Offline is expected. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
      },
    );
  }, [loaded, props.open]);

  return loaded ? <loaded.Sheet {...props} /> : null;
}
