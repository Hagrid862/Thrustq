import type { Metadata } from 'next';
import { WebhooksPage } from '../../../../../components/webhooks-page';

export const metadata: Metadata = { title: 'Webhooks · Thrustq' };

/** The workspace's webhooks (#446), opened from the workspace menu. Owners only: the page decides from the local copy. */
export default function Page() {
  return <WebhooksPage />;
}
