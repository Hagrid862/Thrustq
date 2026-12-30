import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocumentView } from '../../../../../components/document-view';
import { isDocumentId } from '../../../../../lib/routes';

export const metadata: Metadata = { title: 'Document · Thrustq' };

/** One document (#710), addressed by its id. */
export default async function DocumentPage({ params }: PageProps<'/[workspace]/documents/[documentId]'>) {
  const { workspace, documentId } = await params;
  if (!isDocumentId(documentId)) notFound();
  return <DocumentView workspace={workspace} documentId={documentId} />;
}
