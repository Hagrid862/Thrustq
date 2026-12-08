import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShellPlaceholder } from '../../../../../components/shell-placeholder';
import { isTeamId } from '../../../../../lib/routes';

export const metadata: Metadata = { title: 'Team · Thrustq' };

/** A team's list: the issues of its projects the person can see (#110). Addressed by the team's id. */
export default async function TeamPage({ params }: PageProps<'/[workspace]/team/[teamId]'>) {
  const { teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <ShellPlaceholder title="Team" />;
}
