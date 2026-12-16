import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CyclesView } from '../../../../../../components/cycles-view';
import { isTeamId } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Cycles · Thrustq' };

/** A team's cycles, past, current and upcoming, with dates and progress (P1, #427). */
export default async function CyclesPage({ params }: PageProps<'/[workspace]/team/[teamId]/cycles'>) {
  const { workspace, teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <CyclesView workspace={workspace} teamId={teamId} />;
}
