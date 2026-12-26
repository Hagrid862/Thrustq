import type { Metadata } from 'next';
import { PreferencesPage } from '../../../../../components/preferences-page';

export const metadata: Metadata = { title: 'Preferences · Thrustq' };

/** The person's theme, keyboard and git branch choices, opened from Settings. Any member sees it: the choices are theirs. */
export default function Page() {
  return <PreferencesPage />;
}
