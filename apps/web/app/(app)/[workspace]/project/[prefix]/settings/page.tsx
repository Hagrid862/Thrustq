import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShellPlaceholder } from '../../../../../../components/shell-placeholder';
import { isProjectPrefix } from '../../../../../../lib/routes';

export const metadata: Metadata = { title: 'Project settings · Thrustq' };

/** Project settings: rename, access and members (#182). */
export default async function ProjectSettingsPage({ params }: PageProps<'/[workspace]/project/[prefix]/settings'>) {
  const { prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  return <ShellPlaceholder title="Project settings" />;
}
