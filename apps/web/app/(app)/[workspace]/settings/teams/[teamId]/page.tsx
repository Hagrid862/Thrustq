import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TeamSettings } from '../../../../../../components/team-settings';
import { isTeamId } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Team settings · Thrustq' };

/** Team settings: rename and members, owners only (#180). The page decides from the local copy who may see it. */
export default async function TeamSettingsPage({ params }: PageProps<'/[workspace]/settings/teams/[teamId]'>) {
  const { teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <TeamSettings teamId={teamId} />;
}
