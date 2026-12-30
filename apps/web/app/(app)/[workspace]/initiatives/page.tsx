import type { Metadata } from 'next';
import { InitiativesPage } from '../../../../components/initiatives-page';

export const metadata: Metadata = { title: 'Initiatives · Thrustq' };

/** The workspace's initiatives (#709), read from the local copy. */
export default async function InitiativesRoute({ params }: PageProps<'/[workspace]/initiatives'>) {
  const { workspace } = await params;
  return <InitiativesPage workspace={workspace} />;
}
