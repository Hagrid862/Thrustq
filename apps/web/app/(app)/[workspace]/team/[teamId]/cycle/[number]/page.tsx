import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CycleView } from '../../../../../../../components/cycle-view';
import { isCycleNumber, isTeamId } from '../../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Cycle · Thrustq' };

/** A team's cycle by its number (P1, #427): its issues, list or board, with dates and progress. */
export default async function CyclePage({ params }: PageProps<'/[workspace]/team/[teamId]/cycle/[number]'>) {
  const { workspace, teamId, number } = await params;
  if (!isTeamId(teamId) || !isCycleNumber(number)) notFound();
  return <CycleView workspace={workspace} teamId={teamId} number={Number(number)} />;
}
