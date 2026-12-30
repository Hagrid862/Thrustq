import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { InitiativePage } from '../../../../../components/initiative-page';
import { isInitiativeId } from '../../../../../lib/routes';

export const metadata: Metadata = { title: 'Initiative · Thrustq' };

/** An initiative (#709). The page decides from the local copy. */
export default async function InitiativeRoute({ params }: PageProps<'/[workspace]/initiative/[initiativeId]'>) {
  const { workspace, initiativeId } = await params;
  if (!isInitiativeId(initiativeId)) notFound();
  return <InitiativePage workspace={workspace} initiativeId={initiativeId} />;
}
