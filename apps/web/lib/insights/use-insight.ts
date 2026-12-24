'use client';

import { todayOf } from '../cycle/cycles';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters } from '../filters/model';
import { useQuery } from '../store';
import { useSyncIdentity } from '../sync/provider';
import type { InsightConfig } from './model';
import { type InsightResult, selectInsight } from './select';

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
