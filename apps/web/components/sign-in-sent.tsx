'use client';

import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import { useEffect, useId, useRef, useState } from 'react';
import type { confirmWithCode } from '../lib/auth/sign-in-confirm';
import { requestSignIn, signInErrorMessage } from '../lib/auth/sign-in-request';
import { cx } from '../lib/cx';
import { invitationTokenFor } from '../lib/invitation/pending';
import { AuthHeading } from './auth-heading';
import { authLink } from './auth-link';
import { Button } from './button';
import { SignInCodeForm } from './sign-in-code-form';

/** "Resend link" waits this long after an email was sent, so a slow email gets the chance to arrive first (F1). */
export const RESEND_DELAY_SECONDS = 30;

/** The wait after a 429 that names none. */
const RATE_LIMIT_FALLBACK_SECONDS = 60;

type Props = {
  /** The address the email went to, as the API stored it. Kept in memory, never in the URL. */
  email: string;
  /** The page to open after sign-in, already `safeReturnTo`. A new email carries it again. */
  returnTo: string;
  /** Back to the email step, with the address filled in. */
  onChangeEmail: () => void;
  /** Signed in with the code: open `to`. */
  onSignedIn: (to: string) => void;
  /** The address may not sign in: the invite-only state. */
  onInviteOnly: () => void;
  /** For tests. */
  request?: typeof requestSignIn;
  /** For tests. */
  confirm?: typeof confirmWithCode;
};

/** "0:24", "5:00": a wait as the button shows it. */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * Seconds left until `until` (a `Date.now()` time), 0 once it has passed. Worked out on every render, so a new `until`
 * shows at once (no render where the button looks ready); a timer re-renders once a second while time is left.
 */
function useCountdown(until: number): number {
  const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const [, tick] = useState(0);
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setInterval(() => {
      tick((value) => value + 1);
      if (until <= Date.now()) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return seconds;
}

/**
 * "Check your email" after a sign-in request (F1 step 2), with the sign-in code field: the link works on any device,
 * the code here, and either one signs in. "Resend link" becomes available after `RESEND_DELAY_SECONDS`; a new email
 * voids the old link and code, so the field is cleared. A 429 says how long to wait and keeps the button waiting that
 * long. Everything stays on this page, so the address never goes into the URL.
 */
export function SignInSent({
  email,
  returnTo,
  onChangeEmail,
  onSignedIn,
  onInviteOnly,
  request = requestSignIn,
  confirm,
}: Props) {
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_DELAY_SECONDS * 1000);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<{ text: string; error: boolean }>();
  // A new email remounts the code form: its value and error belong to the old code.
  const [generation, setGeneration] = useState(0);
  const busy = useRef(false);
  const bodyId = useId();
  const wait = useCountdown(resendAt);

  async function resend() {
    if (busy.current || wait > 0) return;
    busy.current = true;
    setResending(true);
    setResendMessage(undefined);
    // The invitation's token goes again: without it an address allowed in only by a link says invite-only.
    const invitationToken = invitationTokenFor(returnTo);
    const outcome = invitationToken
      ? await request(email, returnTo, undefined, invitationToken)
      : await request(email, returnTo);
    busy.current = false;
    setResending(false);
    switch (outcome.kind) {
      case 'invite-only':
        onInviteOnly();
        return;
      case 'sent':
        setGeneration((value) => value + 1);
        setResendAt(Date.now() + RESEND_DELAY_SECONDS * 1000);
        setResendMessage({ text: 'We sent a new link and code. The old ones no longer work.', error: false });
        return;
      case 'rate-limited':
        setResendAt(Date.now() + (outcome.retryAfterSeconds ?? RATE_LIMIT_FALLBACK_SECONDS) * 1000);
        setResendMessage({ text: signInErrorMessage(outcome) ?? '', error: true });
        return;
      default:
        setResendMessage({ text: signInErrorMessage(outcome) ?? 'Something went wrong. Try again.', error: true });
    }
  }

  const waiting = wait > 0;

  return (
    <div className="flex flex-col gap-24">
      <AuthHeading
        bodyId={bodyId}
        body={
          <>
            We sent a sign-in link and code to <span className="wrap-anywhere text-text-primary">{email}</span>. Open
            the link on any device, or enter the code here. They work for {SIGN_IN_EXPIRES_IN_MINUTES} minutes.
          </>
        }
      >
        Check your email
      </AuthHeading>
      <SignInCodeForm
        key={generation}
        email={email}
        onSignedIn={onSignedIn}
        onInviteOnly={onInviteOnly}
        confirm={confirm}
        // The code is what to do here. Not after a resend: focus stays on "Resend link".
        autoFocus={generation === 0}
        describedBy={bodyId}
      />
      <div className="flex flex-col gap-8">
        {/* Pulled out by the text buttons' padding, so their labels line up with the column. */}
        <div className="-ml-8 flex flex-wrap items-center gap-x-8 gap-y-4">
          <Button
            variant="text"
            onClick={resend}
            aria-disabled={waiting || resending}
            // The wait is information, so the one control keeps a readable colour while it cannot be pressed.
            className={cx(authLink, waiting && 'text-text-tertiary! no-underline!')}
          >
            {resending ? (
              'Sending…'
            ) : waiting ? (
              <span className="tabular-nums">Resend link in {clock(wait)}</span>
            ) : (
              'Resend link'
            )}
          </Button>
          <Button variant="text" onClick={onChangeEmail} className={authLink}>
            Use a different email
          </Button>
        </div>
        {/* Always in the page, so a screen reader announces the message as it appears. */}
        <p
          role="status"
          className={cx('text-small empty:hidden', resendMessage?.error ? 'text-danger-text' : 'text-text-secondary')}
        >
          {resendMessage?.text}
        </p>
      </div>
    </div>
  );
}
