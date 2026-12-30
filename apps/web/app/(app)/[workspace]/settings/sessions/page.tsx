import type { Metadata } from 'next';
import { SessionsPage } from '../../../../../components/sessions-page';

export const metadata: Metadata = { title: 'Sessions · Thrustq' };

/** Where the person is signed in (#700), one of the settings pages. Any member sees it: the sessions are theirs. */
export default function Page() {
  return <SessionsPage />;
}
