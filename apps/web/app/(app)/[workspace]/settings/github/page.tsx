import type { Metadata } from 'next';
import { GithubPage } from '../../../../../components/github-page';

export const metadata: Metadata = { title: 'GitHub · Thrustq' };

/** The GitHub integration (#693), opened from the workspace menu. Owners only: the page decides from the local copy. */
export default function Page() {
  return <GithubPage />;
}
