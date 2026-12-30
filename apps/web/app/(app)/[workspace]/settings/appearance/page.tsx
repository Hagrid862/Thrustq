import type { Metadata } from 'next';
import { AppearancePage } from '../../../../../components/appearance-page';

export const metadata: Metadata = { title: 'Appearance · Thrustq' };

/** How the app looks in this browser: the theme. Any member sees it. */
export default function Page() {
  return <AppearancePage />;
}
