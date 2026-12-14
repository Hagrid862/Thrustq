import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProjectView } from '../../../../../components/project-view';
import { firstRunParam, isProjectPrefix } from '../../../../../lib/routes';

export async function generateMetadata({ params }: PageProps<'/[workspace]/project/[prefix]'>): Promise<Metadata> {
  const { prefix } = await params;
  return { title: isProjectPrefix(prefix) ? `${prefix} · Thrustq` : 'Not found' };
}

/**
 * A project's issues, as list or board (#108 onwards). Addressed by its prefix, which never changes (D15) and is unique
 * in the workspace. The view reads the local copy (#189); `?first-run` only picks the empty state with both hints, F1
 * step 7, and the data decides everything else.
 */
export default async function ProjectPage({ params, searchParams }: PageProps<'/[workspace]/project/[prefix]'>) {
  const { workspace, prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  const firstRun = (await searchParams)[firstRunParam] !== undefined;
  return <ProjectView workspace={workspace} prefix={prefix} firstRun={firstRun} />;
}
