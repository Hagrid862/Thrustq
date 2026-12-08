import { notFound } from 'next/navigation';
import { AppShell } from '../../../components/app-shell';
import { Sidebar } from '../../../components/sidebar';
import { isWorkspaceSlug } from '../../../lib/routes';

/**
 * Shell C around every page of a workspace (#169). A segment that can't be a workspace slug is Not found
 * outside the shell: there is no workspace to show a sidebar for.
 */
export default async function WorkspaceLayout({ children, params }: LayoutProps<'/[workspace]'>) {
  const { workspace } = await params;
  if (!isWorkspaceSlug(workspace)) notFound();

  return <AppShell sidebar={<Sidebar workspace={workspace} />}>{children}</AppShell>;
}
