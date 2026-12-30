import type { Metadata } from 'next';
import { TrashView } from '../../../../components/trash-view';

export const metadata: Metadata = { title: 'Trash · Thrustq' };

/** The deleted issues that can still be restored (#697). The local copy doesn't hold them: the server lists them. */
export default async function TrashPage({ params }: PageProps<'/[workspace]/trash'>) {
  const { workspace } = await params;
  return <TrashView workspace={workspace} />;
}
