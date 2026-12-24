import type { Metadata } from 'next';
import { InsightsPageView } from '../../../../components/insights-page-view';

export const metadata: Metadata = { title: 'Insights · Thrustq' };

/** Counts, cycle time, lead time, throughput, burn-up and the dashboard (#711), worked out from the local copy. */
export default async function InsightsPage({ params }: PageProps<'/[workspace]/insights'>) {
  const { workspace } = await params;
  return <InsightsPageView workspace={workspace} />;
}
