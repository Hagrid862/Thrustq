import type { Metadata } from 'next';
import { KeyboardPage } from '../../../../../components/keyboard-page';

export const metadata: Metadata = { title: 'Keyboard shortcuts · Thrustq' };

/** Every shortcut, and the switch for the single-key ones. Any member sees it. */
export default function Page() {
  return <KeyboardPage />;
}
