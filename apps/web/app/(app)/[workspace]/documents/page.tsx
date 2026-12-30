import type { Metadata } from 'next';
import { DocumentsView } from '../../../../components/documents-view';

export const metadata: Metadata = { title: 'Documents · Thrustq' };

/** The documents of the workspace, its teams and projects (#710), read from the local copy. */
export default async function DocumentsPage({ params }: PageProps<'/[workspace]/documents'>) {
  const { workspace } = await params;
  return <DocumentsView workspace={workspace} />;
}
