import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProjectSettings } from '../../../../../../components/project-settings';
import { isProjectPrefix } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Project settings · Thrustq' };

/** Project settings: rename, access and members, owners only (#182). The page decides from the local copy who may see it. */
export default async function ProjectSettingsPage({ params }: PageProps<'/[workspace]/project/[prefix]/settings'>) {
  const { prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  return <ProjectSettings prefix={prefix} />;
}
