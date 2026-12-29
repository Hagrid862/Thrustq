'use client';

import dynamic from 'next/dynamic';
import { useParams, useSearchParams } from 'next/navigation';
import { InsightTabs } from './insight-tabs';
import { ChartPlaceholder } from './insight-tile';
import { InsightsView } from './insights-view';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

// Loaded when it is opened, so the charts page doesn't carry it (bundle budget).
const DashboardView = dynamic(() => import('./dashboard-view').then((module) => module.DashboardView), {
  loading: () => <Loading />,
});

/** The page's frame while it loads: the header stays as it is on both pages. */
function Loading() {
  const { workspace } = useParams<{ workspace: string }>();
  return (
    <>
      <ShellHeader title="Insights" pages={<InsightTabs workspace={workspace} current="dashboard" />} />
      <ShellContent>
        <ChartPlaceholder />
      </ShellContent>
    </>
  );
}

/** `/{workspace}/insights`: one chart, or with `?view=dashboard` the charts a person kept (#711). */
export function InsightsPageView({ workspace }: { workspace: string }) {
  return useSearchParams().get('view') === 'dashboard' ? (
    <DashboardView workspace={workspace} />
  ) : (
    <InsightsView workspace={workspace} />
  );
}
