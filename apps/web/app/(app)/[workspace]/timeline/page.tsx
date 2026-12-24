import type { Metadata } from 'next';
import { TimelinePage } from '../../../../components/timeline-page';

export const metadata: Metadata = { title: 'Timeline · Thrustq' };

/** The projects and milestones on a time axis, grouped by initiative (#709), read from the local copy. */
export default async function TimelineRoute({ params }: PageProps<'/[workspace]/timeline'>) {
  const { workspace } = await params;
  return <TimelinePage workspace={workspace} />;
}
