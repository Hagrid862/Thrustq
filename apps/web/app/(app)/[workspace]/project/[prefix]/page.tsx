import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FirstRunEmptyState } from '../../../../../components/first-run-empty-state';
import { ShellContent } from '../../../../../components/shell-content';
import { ShellHeader } from '../../../../../components/shell-header';
import { ShellPlaceholder } from '../../../../../components/shell-placeholder';
import { firstRunParam, isProjectPrefix } from '../../../../../lib/routes';

export async function generateMetadata({ params }: PageProps<'/[workspace]/project/[prefix]'>): Promise<Metadata> {
  const { prefix } = await params;
  return { title: isProjectPrefix(prefix) ? `${prefix} · Thrustq` : 'Not found' };
}

/**
 * A project's issues, as list or board (#108, #110 onwards). Addressed by its prefix, which never changes
 * (D15) and is unique in the workspace.
 *
 * Right after the workspace is created (`firstRunPath`), its Triage project is known to be empty, so the first-run
 * empty state shows (F1 step 7). Once the list reads the local store (#108), the data decides instead.
 */
export default async function ProjectPage({ params, searchParams }: PageProps<'/[workspace]/project/[prefix]'>) {
  const { workspace, prefix } = await params;
  if (!isProjectPrefix(prefix)) notFound();
  if ((await searchParams)[firstRunParam] === undefined) return <ShellPlaceholder title={prefix} />;
  return (
    <>
      <ShellHeader title={prefix} />
      <ShellContent>
        <FirstRunEmptyState workspace={workspace} prefix={prefix} />
      </ShellContent>
    </>
  );
}
