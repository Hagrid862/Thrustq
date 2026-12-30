import type { Metadata } from 'next';
import { ArchiveView } from '../../../../components/archive-view';

export const metadata: Metadata = { title: 'Archive · Thrustq' };

/** The archived issues (#697), read from the local copy. */
export default async function ArchivePage({ params }: PageProps<'/[workspace]/archive'>) {
  const { workspace } = await params;
  return <ArchiveView workspace={workspace} />;
}
