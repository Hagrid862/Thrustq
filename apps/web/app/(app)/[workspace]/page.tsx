import { redirect } from 'next/navigation';
import { routes } from '../../../lib/routes';

/** The workspace root opens My issues, the start page. */
export default async function WorkspacePage({ params }: PageProps<'/[workspace]'>) {
  const { workspace } = await params;
  redirect(routes.myIssues(workspace));
}
