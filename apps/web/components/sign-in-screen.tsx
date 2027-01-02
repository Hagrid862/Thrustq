'use client';

import { useEffect, useState } from 'react';
import { checkSignedIn } from '../lib/auth/check-signed-in';
import { AuthHeading } from './auth-heading';
import { SignInEmailForm } from './sign-in-email-form';
import { SignInInviteOnly } from './sign-in-invite-only';
import { SignInSent } from './sign-in-sent';
import { StepSwap } from './step-swap';

type Step = { kind: 'email'; email: string } | { kind: 'sent'; email: string } | { kind: 'invite-only'; email: string };

type Props = {
  /** The page to open after sign-in, already `safeReturnTo`. It stays here for every step, and goes with every email. */
  returnTo: string;
  /** For tests. Asks who is signed in; resolves with a session, rejects without one. */
  check?: () => Promise<unknown>;
  /**
   * For tests. A full page load, like `redirectToSignIn`: after sign-in it drops what the signed-out page had in
   * memory, and `replace` keeps sign-in out of the Back history.
   */
  navigate?: (path: string) => void;
};

const replace = (path: string) => window.location.replace(path);

/**
 * `[SIGNIN]` (F1): the steps of signing in, in the auth column: the email, "Check your email" with the sign-in code,
 * and invite-only. A code that signs in opens the page the API names (`redirectPath`, the `returnTo` sent with the
 * request, checked again with `safeReturnTo`), or the start page. Someone already signed in goes straight on to
 * `returnTo`. The answer of `GET /api/auth/me` decides; a 401 here redirects nowhere (`redirectToSignIn` ignores the
 * sign-in pages), and without an answer (offline) the form simply stays.
 */
export function SignInScreen({ returnTo, check = checkSignedIn, navigate = replace }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'email', email: '' });

  useEffect(() => {
    let active = true;
    check().then(
      () => active && navigate(returnTo),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [check, navigate, returnTo]);

  const changeEmail = (email: string) => () => setStep({ kind: 'email', email });

  const screen = () => {
    switch (step.kind) {
      case 'sent':
        return (
          <SignInSent
            email={step.email}
            returnTo={returnTo}
            onChangeEmail={changeEmail(step.email)}
            onSignedIn={navigate}
            onInviteOnly={() => setStep({ kind: 'invite-only', email: step.email })}
          />
        );
      case 'invite-only':
        return <SignInInviteOnly email={step.email} onChangeEmail={changeEmail(step.email)} />;
      default:
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading body="Enter your email address. We'll send you a link and a code to sign in.">
              Sign in to Thrustq
            </AuthHeading>
            <SignInEmailForm
              returnTo={returnTo}
              defaultEmail={step.email}
              // The one thing to do on this screen: the person types the address at once.
              autoFocus
              onDone={({ kind, email }) => setStep({ kind, email })}
            />
          </div>
        );
    }
  };

  return <StepSwap step={step.kind}>{screen()}</StepSwap>;
}
