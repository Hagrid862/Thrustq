import type { Metadata } from 'next';
import { SessionsPage } from '../../../../../components/sessions-page';

export const metadata: Metadata = { title: 'Sessions · Thrustq' };

/** Where the person is signed in (#700), opened from the workspace menu. Any member sees it: the sessions are theirs. */
export default function Page() {
  return <SessionsPage />;
}
