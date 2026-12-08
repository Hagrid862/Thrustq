import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import type { Metadata } from 'next';
import { AuthBrandPanel } from '../../components/auth-brand-panel';
import { AuthLayout } from '../../components/auth-layout';
import { AuthProductPreview } from '../../components/auth-product-preview';
import { SignInScreen } from '../../components/sign-in-screen';
import { returnToParam, safeReturnTo } from '../../lib/auth/return-to';

export const metadata: Metadata = { title: 'Sign in · Thrustq' };

const headline = 'Issue tracking at the speed of your keyboard';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `[SIGNIN]` (F1, #173): the email step and the invite-only state in the auth split layout; "Check your email" and
 * the code entry follow on this page (#174). `returnTo` is checked here, once, with `safeReturnTo`.
 */
export default async function SignInPage({ searchParams }: Props) {
  const value = (await searchParams)[returnToParam];
  const returnTo = safeReturnTo(typeof value === 'string' ? value : undefined);

  return (
    <AuthLayout
      heroHeadline={headline}
      footer={`No password needed. The link and code work for ${SIGN_IN_EXPIRES_IN_MINUTES} minutes.`}
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog="Board view: move issues between statuses"
          headline={headline}
          body="Thrustq keeps your team's issues on this device, so every view opens at once and keeps working offline."
          preview={<AuthProductPreview />}
        />
      }
    >
      <SignInScreen returnTo={returnTo} />
    </AuthLayout>
  );
}
