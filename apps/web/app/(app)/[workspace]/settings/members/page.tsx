import type { Metadata } from 'next';
import { MembersPage } from '../../../../../components/members-page';

export const metadata: Metadata = { title: 'Members · Thrustq' };

/** The workspace members page (#95), a page of Settings. */
export default function Page() {
  return <MembersPage />;
}
