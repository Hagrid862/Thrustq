import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SavedViewPage } from '../../../../../components/saved-view-page';
import { isSavedViewId } from '../../../../../lib/routes';

export const metadata: Metadata = { title: 'Saved view · Thrustq' };

/** A saved view (F19, #129): personal, addressed by its id. Anyone else's id is Not found, like one that doesn't exist. */
export default async function ViewPage({ params }: PageProps<'/[workspace]/views/[viewId]'>) {
  const { workspace, viewId } = await params;
  if (!isSavedViewId(viewId)) notFound();
  return <SavedViewPage workspace={workspace} viewId={viewId} />;
}
