'use client';

import { useSearchParams } from 'next/navigation';
import { DashboardView } from './dashboard-view';
import { InsightsView } from './insights-view';

/** `/{workspace}/insights`: one chart, or with `?view=dashboard` the charts a person kept (#711). */
export function InsightsPageView({ workspace }: { workspace: string }) {
  return useSearchParams().get('view') === 'dashboard' ? (
    <DashboardView workspace={workspace} />
  ) : (
    <InsightsView workspace={workspace} />
  );
}
