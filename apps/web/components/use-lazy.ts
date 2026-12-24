'use client';

import { useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';

/**
 * What `load` brings, fetched as soon as the caller is up, so it is not in a first load (#609) and the shell worker
 * still has it offline. `undefined` until it is there. A fetch that failed is tried again when `retry` changes. `load`
 * must be the same function on every render.
 */
export function useLazy<T>(load: () => Promise<T>, retry?: unknown): T | undefined {
  const [loaded, setLoaded] = useState<{ value: T }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `retry` is the moment to try again.
  useEffect(() => {
    if (loaded) return;
    let stopped = false;
    load().then(
      (value) => {
        if (!stopped) setLoaded({ value });
      },
      (error: unknown) => {
        // Offline is expected. Anything else is worth knowing.
        if (!stopped && navigator.onLine) safeReportError(error);
      },
    );
    return () => {
      stopped = true;
    };
  }, [loaded, load, retry]);

  return loaded?.value;
}
