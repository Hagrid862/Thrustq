import type { Metadata } from 'next';
import { MyIssuesView } from '../../../../components/my-issues-view';

export const metadata: Metadata = { title: 'My issues · Thrustq' };

/** My issues, the start page (F10, #110): what is assigned to the person, read from the local copy. */
export default async function MyIssuesPage({ params }: PageProps<'/[workspace]/my-issues'>) {
  const { workspace } = await params;
  return <MyIssuesView workspace={workspace} />;
}
