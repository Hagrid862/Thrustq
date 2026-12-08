import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShellPlaceholder } from '../../../../../components/shell-placeholder';
import { isProjectPrefix } from '../../../../../lib/routes';

export async function generateMetadata({ params }: PageProps<'/[workspace]/project/[prefix]'>): Promise<Metadata> {
  const { prefix } = await params;
  return { title: isProjectPrefix(prefix) ? `${prefix} · Thrustq` : 'Not found' };
}

/**
 * A project's issues, as list or board (#108, #110 onwards). Addressed by its prefix, which never changes
 * (D15) and is unique in the workspace.
 */
export default async function ProjectPage({ params }: PageProps<'/[workspace]/project/[prefix]'>) {
  const { prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  return <ShellPlaceholder title={prefix} />;
}
