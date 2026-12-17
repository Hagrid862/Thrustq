import type { Metadata } from 'next';
import { NotificationPreferencesPage } from '../../../../../components/notification-preferences-page';

export const metadata: Metadata = { title: 'Notifications · Thrustq' };

/** The person's own notification switches for this workspace (#442), opened from the workspace menu. Any member sees it. */
export default function Page() {
  return <NotificationPreferencesPage />;
}
