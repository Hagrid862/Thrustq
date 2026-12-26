'use client';

import { todayOf } from '../cycle/cycles';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters } from '../filters/model';
import { useQuery } from '../store';
import { useSyncIdentity } from '../sync/provider';
import type { InsightConfig } from './model';
import { type Overview, selectOverview } from './overview-figures';
import { type InsightResult, selectInsight } from './select';

/** The overview above the chart, under the same filters (`lib/insights/overview-figures.ts`). */
export function useOverview(filters: IssueFilters): Overview {
  const userId = useSyncIdentity()?.userId;
  const today = todayOf(Date.now());
  const clock = useFilterClockKey(filters);
  return useQuery(`overview:${userId}:${filtersKey(filters)}:${today}:${clock}`, (query) =>
    userId ? selectOverview(query, userId, filters, today) : { kind: 'loading' as const },
  );
}

/** A chart of the local copy, worked out again when something it read changes. */
export function useInsight(config: InsightConfig, filters: IssueFilters): InsightResult {
  const userId = useSyncIdentity()?.userId;
  const today = todayOf(Date.now());
  const clock = useFilterClockKey(filters);
  const key = `insight:${userId}:${JSON.stringify(config)}:${filtersKey(filters)}:${today}:${clock}`;
  return useQuery(key, (query) =>
    userId ? selectInsight(query, userId, config, filters, today) : { kind: 'loading' as const },
  );
}
