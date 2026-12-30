import type { Metadata } from 'next';
import { TeamsPage } from '../../../../../components/teams-page';

export const metadata: Metadata = { title: 'Teams · Thrustq' };

/** The teams the person can see, to join and leave (#715), read from the local copy. */
export default async function TeamsRoute({ params }: PageProps<'/[workspace]/settings/teams'>) {
  const { workspace } = await params;
  return <TeamsPage workspace={workspace} />;
}
