import type { Metadata } from 'next';
import { SignInConfirm } from '../../../components/sign-in-confirm';
import { SignInLayout } from '../../../components/sign-in-layout';

export const metadata: Metadata = {
  title: 'Sign in · Thrustq',
  // The token never reaches the server (it is in the fragment); no `Referer` names this page either.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * `[SIGNIN-CONFIRM]` (F1, ADR 0003): the page the magic link opens, `/sign-in/confirm#token=…`. Not prototyped: the
 * auth split layout with one "Sign in" button. Opening it signs nobody in; the button does.
 */
export default function SignInConfirmPage() {
  return (
    <SignInLayout>
      <SignInConfirm />
    </SignInLayout>
  );
}
