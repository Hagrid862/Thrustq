import type { Metadata } from 'next';
import { ProjectsPage } from '../../../../components/projects-page';

export const metadata: Metadata = { title: 'Projects · Thrustq' };

/** Every project the person can see, with sorting and filtering (#696), read from the local copy. */
export default async function ProjectsRoute({ params }: PageProps<'/[workspace]/projects'>) {
  const { workspace } = await params;
  return <ProjectsPage workspace={workspace} />;
}
