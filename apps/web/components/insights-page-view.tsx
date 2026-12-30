'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { InsightsView } from './insights-view';
import { SkeletonList } from './skeleton-list';

// Loaded when it is opened, so the charts page doesn't carry it (bundle budget).
const DashboardView = dynamic(() => import('./dashboard-view').then((module) => module.DashboardView), {
  loading: () => <SkeletonList />,
});

/** `/{workspace}/insights`: one chart, or with `?view=dashboard` the charts a person kept (#711). */
export function InsightsPageView({ workspace }: { workspace: string }) {
  return useSearchParams().get('view') === 'dashboard' ? (
    <DashboardView workspace={workspace} />
  ) : (
    <InsightsView workspace={workspace} />
  );
}
