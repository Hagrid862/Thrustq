import type { Metadata } from 'next';
import { SearchPage } from '../../../../components/search-page';

export const metadata: Metadata = { title: 'Search · Thrustq' };

/** Search issues and projects, with filters and recent searches (#706), read from the local copy. */
export default async function SearchRoute({ params }: PageProps<'/[workspace]/search'>) {
  const { workspace } = await params;
  return <SearchPage workspace={workspace} />;
}
