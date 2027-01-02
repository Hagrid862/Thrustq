import type { Metadata } from 'next';
import { ImportPage } from '../../../../../components/import-page';

export const metadata: Metadata = { title: 'Import · Thrustq' };

/** Import of issues from GitHub and Linear, one of the settings pages. Owners only: the page decides from the local copy. */
export default async function Page({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return <ImportPage workspace={workspace} />;
}
