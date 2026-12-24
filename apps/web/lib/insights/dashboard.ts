/**
 * The charts of a dashboard (#711, #777, docs/product/insights.md): each is the address of a chart, so it holds names of
 * measures and dimensions and the IDs of filters, never a number or a title. The dashboards are synced rows; this is
 * what a person starts from before they have one, and the list an older version of the app kept in the browser.
 */
import { DASHBOARD_CHART_MAX_LENGTH, DASHBOARD_MAX_CHARTS } from '@thrustq/shared';

/** What a dashboard holds before its person changes it. */
export const DEFAULT_CHARTS: readonly string[] = [
  '',
  'measure=throughput',
  'measure=cycle_time&slice=project',
  'measure=burnup',
];

export const FIRST_DASHBOARD_NAME = 'My dashboard';
/** The name of the browser's old list when the person already has a dashboard. */
export const BROWSER_DASHBOARD_NAME = 'Dashboard from this browser';

export type DashboardOwner = { userId: string; workspaceId: string };

const PREFIX = 'thrustq:dashboard:';

/** Where the versions before #777 kept the one dashboard of an account and workspace. */
export const legacyKey = ({ userId, workspaceId }: DashboardOwner) => `${PREFIX}${userId}:${workspaceId}`;

/** A stored list as charts a dashboard takes; `null` when there is nothing readable. */
export function parseDashboard(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const charts = value.filter(
      (entry): entry is string => typeof entry === 'string' && entry.length <= DASHBOARD_CHART_MAX_LENGTH,
    );
    return [...new Set(charts)].slice(0, DASHBOARD_MAX_CHARTS);
  } catch {
    return null;
  }
}

export const isDefaultCharts = (charts: readonly string[]) =>
  charts.length === DEFAULT_CHARTS.length && charts.every((chart, at) => chart === DEFAULT_CHARTS[at]);

export function legacyDashboard(owner: DashboardOwner): string[] | null {
  try {
    return parseDashboard(window.localStorage.getItem(legacyKey(owner)));
  } catch {
    return null;
  }
}

export function forgetLegacyDashboard(owner: DashboardOwner): void {
  try {
    window.localStorage.removeItem(legacyKey(owner));
  } catch {
    // A browser that keeps nothing has nothing to forget.
  }
}

/** Every kept list but those of `keep`: sign-out, and another account signing in on this browser. */
export function forgetLegacyDashboards(keep: readonly DashboardOwner[] = []): void {
  try {
    const kept = new Set(keep.map(legacyKey));
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX) && !kept.has(key)) window.localStorage.removeItem(key);
    }
  } catch {
    // Nothing to forget where storage can't be reached.
  }
}

/** What "My dashboard" shows while the person has none. */
export const startingCharts = (owner: DashboardOwner): readonly string[] => legacyDashboard(owner) ?? DEFAULT_CHARTS;
