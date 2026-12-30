import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProjectOverview } from '../../../../../../components/project-overview';
import { isProjectPrefix } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Project overview · Thrustq' };

/** A project's description, properties, milestones and updates (#696). The page decides from the local copy. */
export default async function ProjectOverviewPage({ params }: PageProps<'/[workspace]/project/[prefix]/overview'>) {
  const { workspace, prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  return <ProjectOverview workspace={workspace} prefix={prefix} />;
}
