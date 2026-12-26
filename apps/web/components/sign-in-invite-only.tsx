'use client';

import { AuthHeading } from './auth-heading';
import { Button } from './button';

type Props = {
  /** The address the person typed, as the API stored it. */
  email: string;
  /** Back to the email step, with the address filled in. */
  onChangeEmail: () => void;
};

/**
 * The invite-only state of `[SIGNIN]` (F1, D17): the address may not sign in yet and no email was sent. The copy is
 * the glossary's and says nothing about why (no "no account", no allowlist), as the API says nothing either.
 */
export function SignInInviteOnly({ email, onChangeEmail }: Props) {
  return (
    <div className="flex flex-col gap-24">
      <AuthHeading focusOnMount body="Ask someone to invite you, then sign in with the address they invited.">
        Thrustq is invite-only for now
      </AuthHeading>
      <p className="text-body text-text-secondary">
        You tried <span className="wrap-anywhere text-text-primary">{email}</span>.
      </p>
      <Button onClick={onChangeEmail} className="min-h-input w-full max-lg:h-44">
        Use a different email
      </Button>
    </div>
  );
}
