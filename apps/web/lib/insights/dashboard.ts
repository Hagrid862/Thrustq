/**
 * The charts of a person's dashboard (#711, docs/product/insights.md): each is the address of a chart, so it holds names
 * of measures and dimensions and the IDs of filters, never a number or a title. Kept per account and workspace in this
 * browser only; a dashboard shared with a team would need a synced entity.
 */
'use client';

import { useMemo, useSyncExternalStore } from 'react';

const PREFIX = 'thrustq:dashboard:';
export const MAX_CHARTS = 12;

/** What a dashboard holds before its person changes it. */
export const DEFAULT_CHARTS: readonly string[] = [
  '',
  'measure=throughput',
  'measure=cycle_time&slice=project',
  'measure=burnup',
];

export type DashboardOwner = { userId: string; workspaceId: string };

const keyOf = ({ userId, workspaceId }: DashboardOwner) => `${PREFIX}${userId}:${workspaceId}`;

/** The stored charts; the defaults when nothing (or nothing readable) is stored. An emptied dashboard stays empty. */
export function parseDashboard(raw: string): readonly string[] {
  if (!raw) return DEFAULT_CHARTS;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return DEFAULT_CHARTS;
    return [...new Set(value.filter((entry): entry is string => typeof entry === 'string'))].slice(0, MAX_CHARTS);
  } catch {
    return DEFAULT_CHARTS;
  }
}

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function readRaw(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/** `false` when the browser would not keep it. */
function write(owner: DashboardOwner, charts: readonly string[] | null): boolean {
  try {
    if (charts === null) window.localStorage.removeItem(keyOf(owner));
    else window.localStorage.setItem(keyOf(owner), JSON.stringify(charts));
  } catch {
    return false;
  }
  notify();
  return true;
}

export function dashboardCharts(owner: DashboardOwner): readonly string[] {
  return parseDashboard(readRaw(keyOf(owner)));
}

export type AddResult = 'added' | 'there' | 'full' | 'failed';

export function addChart(owner: DashboardOwner, chart: string): AddResult {
  const charts = dashboardCharts(owner);
  if (charts.includes(chart)) return 'there';
  if (charts.length >= MAX_CHARTS) return 'full';
  return write(owner, [...charts, chart]) ? 'added' : 'failed';
}

export function removeChart(owner: DashboardOwner, chart: string): boolean {
  return write(
    owner,
    dashboardCharts(owner).filter((other) => other !== chart),
  );
}

export function resetDashboard(owner: DashboardOwner): boolean {
  return write(owner, null);
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The charts of the person's dashboard; `null` until the person is known. */
export function useDashboard(owner: DashboardOwner | null): readonly string[] | null {
  const key = owner ? keyOf(owner) : null;
  const raw = useSyncExternalStore(
    subscribe,
    () => (key ? readRaw(key) : ''),
    () => '',
  );
  return useMemo(() => (key ? parseDashboard(raw) : null), [key, raw]);
}
