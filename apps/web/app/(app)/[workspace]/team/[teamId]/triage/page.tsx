import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TriageView } from '../../../../../../components/triage-view';
import { isTeamId } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Triage · Thrustq' };

/** A team's triage queue (#708). */
export default async function TriagePage({ params }: PageProps<'/[workspace]/team/[teamId]/triage'>) {
  const { workspace, teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <TriageView workspace={workspace} teamId={teamId} />;
}
