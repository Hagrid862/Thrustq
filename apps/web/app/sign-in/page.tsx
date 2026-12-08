import type { Metadata } from 'next';
import { SignInLayout } from '../../components/sign-in-layout';
import { SignInScreen } from '../../components/sign-in-screen';
import { returnToParam, safeReturnTo } from '../../lib/auth/return-to';

export const metadata: Metadata = { title: 'Sign in · Thrustq' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * `[SIGNIN]` (F1): the email step, "Check your email" with the sign-in code, and the invite-only state, in the auth
 * split layout. `returnTo` is checked here, once, with `safeReturnTo`.
 */
export default async function SignInPage({ searchParams }: Props) {
  const value = (await searchParams)[returnToParam];
  const returnTo = safeReturnTo(typeof value === 'string' ? value : undefined);

  return (
    <SignInLayout>
      <SignInScreen returnTo={returnTo} />
    </SignInLayout>
  );
}
