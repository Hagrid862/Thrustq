'use client';

import { DASHBOARD_CHART_MAX_LENGTH, DASHBOARD_MAX_CHARTS, type SyncRow } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { uuid7 } from '../local-db/uuid7';
import { toast } from '../toast';
import { type DashboardOwner, FIRST_DASHBOARD_NAME, forgetLegacyDashboard, startingCharts } from './dashboard';

/**
 * The dashboard mutations (#777) for the UI. All are offline mutations: the change is in the local copy before the call
 * returns and syncs when it can. A refusal later is rolled back with a toast by the engine.
 */
export function useDashboardActions() {
  const { canEdit, mutate } = useIssueMutation();

  const create = useCallback(
    async (name: string, charts: readonly string[]) => {
      const id = uuid7();
      return (await mutate('dashboard.create', { id, name: name.trim(), charts: [...charts] })) ? id : null;
    },
    [mutate],
  );
  const rename = useCallback(
    async (dashboardId: string, name: string) =>
      (await mutate('dashboard.rename', { dashboard_id: dashboardId, name: name.trim() })) !== null,
    [mutate],
  );
  const addChart = useCallback(
    async (dashboardId: string, chart: string) =>
      (await mutate('dashboard.add_chart', { dashboard_id: dashboardId, chart })) !== null,
    [mutate],
  );
  const removeChart = useCallback(
    async (dashboardId: string, chart: string) =>
      (await mutate('dashboard.remove_chart', { dashboard_id: dashboardId, chart })) !== null,
    [mutate],
  );
  const setSharing = useCallback(
    async (dashboardId: string, teamId: string | null) =>
      (await mutate('dashboard.set_sharing', { dashboard_id: dashboardId, team_id: teamId })) !== null,
    [mutate],
  );
  const remove = useCallback(
    async (dashboardId: string) => (await mutate('dashboard.delete', { dashboard_id: dashboardId })) !== null,
    [mutate],
  );

  /**
   * "Add to dashboard": puts the chart on the person's dashboard, or makes "My dashboard" with it when they have none
   * (`dashboard` is `null`). Says what happened.
   */
  const pin = useCallback(
    async (owner: DashboardOwner, dashboard: SyncRow<'dashboard'> | null, chart: string) => {
      if (chart.length > DASHBOARD_CHART_MAX_LENGTH) {
        toast('This chart has too many filters to keep on a dashboard.');
        return;
      }
      const charts = dashboard?.charts ?? startingCharts(owner);
      const name = dashboard?.name ?? FIRST_DASHBOARD_NAME;
      if (dashboard && charts.includes(chart)) {
        toast(`This chart is on “${name}” already.`);
        return;
      }
      if (!charts.includes(chart) && charts.length >= DASHBOARD_MAX_CHARTS) {
        toast(`“${name}” is full. Remove a chart first.`);
        return;
      }
      if (dashboard) {
        if (await addChart(dashboard.id, chart)) toast(`Added to “${name}”.`);
        return;
      }
      if (await create(name, [...new Set([...charts, chart])])) {
        forgetLegacyDashboard(owner);
        toast(`Added to “${name}”.`);
      }
    },
    [addChart, create],
  );

  return useMemo(
    () => ({ canEdit, create, rename, addChart, removeChart, setSharing, remove, pin }),
    [canEdit, create, rename, addChart, removeChart, setSharing, remove, pin],
  );
}
