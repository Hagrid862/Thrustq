import type { Metadata } from 'next';
import { InsightsView } from '../../../../components/insights-view';

export const metadata: Metadata = { title: 'Insights · Thrustq' };

/** Counts, cycle time, lead time, throughput and burn-up (#711), worked out from the local copy. */
export default async function InsightsPage({ params }: PageProps<'/[workspace]/insights'>) {
  const { workspace } = await params;
  return <InsightsView workspace={workspace} />;
}
