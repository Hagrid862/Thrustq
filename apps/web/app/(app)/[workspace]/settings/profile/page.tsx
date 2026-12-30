import type { Metadata } from 'next';
import { ProfileSettings } from '../../../../../components/profile-settings';

export const metadata: Metadata = { title: 'Profile · Thrustq' };

/** The person's own display name (#585), one of the settings pages. Any member sees it. */
export default function Page() {
  return <ProfileSettings />;
}
