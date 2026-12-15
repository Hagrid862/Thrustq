import type { Metadata } from 'next';
import { AuthBrandPanel } from '../../components/auth-brand-panel';
import { AuthLayout } from '../../components/auth-layout';
import { AuthProductPreview } from '../../components/auth-product-preview';
import { NotificationUnsubscribe } from '../../components/notification-unsubscribe';
import { signInHeadline } from '../../components/sign-in-layout';

export const metadata: Metadata = {
  title: 'Unsubscribe · Thrustq',
  // The token never reaches the server (it is in the fragment); no `Referer` names this page either.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * `/unsubscribe#token=…` (`NOTIFICATION_UNSUBSCRIBE_PAGE_PATH`, #445): the page the links of the notification email
 * open. Public, like `/invite`: the link is the proof, so there is no sign-in. Opening it changes nothing; the button
 * does.
 */
export default function UnsubscribePage() {
  return (
    <AuthLayout
      heroHeadline={signInHeadline}
      footer="Only the emails stop. Your notifications stay in Thrustq."
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog="One click to stop an email"
          headline={signInHeadline}
          body="Thrustq keeps your team's issues on this device, so every view opens at once and keeps working offline."
          preview={<AuthProductPreview />}
        />
      }
    >
      <NotificationUnsubscribe />
    </AuthLayout>
  );
}
