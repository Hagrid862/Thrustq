import type { Metadata } from 'next';
import { GithubPage } from '../../../../../components/github-page';

export const metadata: Metadata = { title: 'Integrations · Thrustq' };

/** The integrations page: GitHub and GitLab (#693) and Sentry (#707), opened from the workspace menu. Owners only: the page decides from the local copy. */
export default function Page() {
  return <GithubPage />;
}
