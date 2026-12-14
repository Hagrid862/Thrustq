import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TeamView } from '../../../../../components/team-view';
import { isTeamId } from '../../../../../lib/routes';

export const metadata: Metadata = { title: 'Team · Thrustq' };

/** A team's list: the issues of its projects the person can see (F9, #110). Addressed by the team's id. */
export default async function TeamPage({ params }: PageProps<'/[workspace]/team/[teamId]'>) {
  const { workspace, teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <TeamView workspace={workspace} teamId={teamId} />;
}
