import type { Metadata } from 'next';
import { InvitationAccept } from '../../components/invitation-accept';

export const metadata: Metadata = {
  title: 'Invitation · Thrustq',
  // The token never reaches the server (it is in the fragment); no `Referer` names this page either.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * `[INVITE-ACCEPT]` (F3): the page an invitation link opens, `/invite#token=…` (`INVITATION_ACCEPT_PATH`). Public: the
 * person may not be signed in yet. Not in the signed-in route group, so it asks nothing of the session itself.
 */
export default function InvitePage() {
  return <InvitationAccept />;
}
