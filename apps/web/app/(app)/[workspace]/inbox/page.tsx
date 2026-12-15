import type { Metadata } from 'next';
import { InboxView } from '../../../../components/inbox-view';

export const metadata: Metadata = { title: 'Inbox · Thrustq' };

/** The Inbox (P7 to P11, #436): the person's notifications, read from the local copy. */
export default async function InboxPage({ params }: PageProps<'/[workspace]/inbox'>) {
  const { workspace } = await params;
  return <InboxView workspace={workspace} />;
}
