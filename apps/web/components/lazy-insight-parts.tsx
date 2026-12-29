'use client';

import { type ComponentProps, type ComponentType, useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import type { InsightIssuesDialog } from './insight-issues-dialog';
import type { InsightScatter } from './insight-scatter';
import { ChartPlaceholder } from './insight-tile';

// Parts of the Insights page loaded when they are first drawn, so they are in no page's first load (bundle budget).

/** A module fetched once. A load that failed is tried anew. */
function once<T>(load: () => Promise<T>) {
  let loaded: T | undefined;
  let loading: Promise<T> | undefined;
  return {
    now: () => loaded,
    get: () => {
      loading ??= load().then(
        (value) => {
          loaded = value;
          return value;
        },
        (error: unknown) => {
          loading = undefined;
          throw error;
        },
      );
      return loading;
    },
  };
}

const dialog = once(() => import('./insight-issues-dialog').then((module) => module.InsightIssuesDialog));
const scatter = once(() => import('./insight-scatter').then((module) => module.InsightScatter));

/** The part once it is here; a load that fails says so and calls `onError`. */
function useLazy<T extends ComponentType<never>>(
  part: ReturnType<typeof once<T>>,
  failure: string,
  onError?: () => void,
) {
  const [Part, setPart] = useState(() => part.now());
  useEffect(() => {
    if (Part) return;
    let stopped = false;
    part.get().then(
      (value) => {
        if (!stopped) setPart(() => value);
      },
      (error: unknown) => {
        if (stopped) return;
        // Offline is expected. Anything else is worth knowing.
        if (navigator.onLine) safeReportError(error);
        toast(failure);
        onError?.();
      },
    );
    return () => {
      stopped = true;
    };
  }, [Part, part, failure, onError]);
  return Part;
}

export function LazyInsightIssuesDialog(props: ComponentProps<typeof InsightIssuesDialog>) {
  const Part = useLazy(dialog, 'Couldn’t open the issues. Try again.', props.onClose);
  return Part ? <Part {...props} /> : null;
}

export function LazyInsightScatter(props: ComponentProps<typeof InsightScatter>) {
  const Part = useLazy(scatter, 'Couldn’t load the chart. Try again.');
  return Part ? <Part {...props} /> : <ChartPlaceholder className="flex-1" />;
}
