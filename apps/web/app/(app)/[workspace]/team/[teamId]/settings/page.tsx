import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShellPlaceholder } from '../../../../../../components/shell-placeholder';
import { isTeamId } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Team settings · Thrustq' };

/** Team settings: rename and members (#180). */
export default async function TeamSettingsPage({ params }: PageProps<'/[workspace]/team/[teamId]/settings'>) {
  const { teamId } = await params;
  if (!isTeamId(teamId)) notFound();
  return <ShellPlaceholder title="Team settings" />;
}
