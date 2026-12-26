'use client';

import { IconLock } from '@tabler/icons-react';
import { AuthFailure, deadEndAction } from './auth-failure';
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
    // The footer promises a link and a code, and none was sent.
    <AuthFailure icon={IconLock} footnote={false}>
      <AuthHeading focusOnMount body="Ask someone to invite you, then sign in with the address they invited.">
        Thrustq is invite-only for now
      </AuthHeading>
      <p className="text-body text-text-secondary">
        You tried <span className="wrap-anywhere text-text-primary">{email}</span>.
      </p>
      <Button variant="primary" onClick={onChangeEmail} className={deadEndAction}>
        Use a different email
      </Button>
    </AuthFailure>
  );
}
