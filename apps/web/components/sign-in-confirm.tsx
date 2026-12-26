'use client';

import { IconLinkOff, IconLock } from '@tabler/icons-react';
import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { signInRoute } from '../lib/auth/return-to';
import { confirmWithToken, signInConfirmMessage, tokenFromHash } from '../lib/auth/sign-in-confirm';
import { cx } from '../lib/cx';
import { AuthFailure, deadEndAction } from './auth-failure';
import { AuthHeading } from './auth-heading';
import { Button, buttonBase, buttonTones } from './button';

type State =
  /** Before the fragment is read (the server render and the first paint). */
  | { kind: 'reading' }
  | { kind: 'ready'; token: string; pending: boolean; error?: string }
  | { kind: 'expired' }
  | { kind: 'invalid-link' }
  | { kind: 'invite-only' };

type Props = {
  /** For tests. */
  confirm?: typeof confirmWithToken;
  /** For tests. A full page load with `replace`, like `SignInScreen`'s. */
  navigate?: (path: string) => void;
};

const replace = (path: string) => window.location.replace(path);

/** Back to `[SIGNIN]`: it navigates, so it is a link that looks like the primary button, 44 px on phones. */
function SignInLink({ children }: { children: string }) {
  return (
    <Link href={signInRoute} className={cx(buttonBase, deadEndAction, buttonTones.primary.enabled)}>
      {children}
    </Link>
  );
}

/**
 * `[SIGNIN-CONFIRM]` (F1, ADR 0003): the page the magic link opens. Opening it signs nobody in, because mail scanners
 * follow links; only the "Sign in" button POSTs the token. The token is in the fragment (`#token=…`), which no request
 * and no `Referer` carries; once read it is also taken out of the address and the history entry, so it stays in this
 * page's memory only. Signed in, the page opens the API's `redirectPath` (checked with `safeReturnTo`) or the start
 * page. An expired or used link, a broken one and invite-only lead back to `[SIGNIN]`.
 */
export function SignInConfirm({ confirm = confirmWithToken, navigate = replace }: Props) {
  const [state, setState] = useState<State>({ kind: 'reading' });
  const sending = useRef(false);
  // What the first read of the fragment found. The effect takes the token out of the address, and React runs effects
  // twice in development (StrictMode): the second run must not read the empty address and call the link broken.
  const link = useRef<{ token: string | undefined }>(null);

  useEffect(() => {
    link.current ??= { token: tokenFromHash(window.location.hash) };
    const { token } = link.current;
    if (window.location.hash) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', `${pathname}${search}`);
    }
    setState(token ? { kind: 'ready', token, pending: false } : { kind: 'invalid-link' });
  }, []);

  async function signIn() {
    if (state.kind !== 'ready' || sending.current) return;
    sending.current = true;
    const { token } = state;
    setState({ kind: 'ready', token, pending: true });
    const outcome = await confirm(token);
    if (outcome.kind === 'signed-in') {
      // Stays pending: the next page loads in place of this one.
      navigate(outcome.to);
      return;
    }
    sending.current = false;
    switch (outcome.kind) {
      case 'expired':
      case 'invalid-link':
      case 'invite-only':
        setState({ kind: outcome.kind });
        return;
      default:
        setState({ kind: 'ready', token, pending: false, error: signInConfirmMessage(outcome) });
    }
  }

  switch (state.kind) {
    case 'expired':
      return (
        <AuthFailure icon={IconLinkOff}>
          <AuthHeading
            focusOnMount
            body={`Send a new one to sign in. A sign-in link works once, for ${SIGN_IN_EXPIRES_IN_MINUTES} minutes.`}
          >
            This link has expired
          </AuthHeading>
          <SignInLink>Send a new link</SignInLink>
        </AuthFailure>
      );
    case 'invalid-link':
      return (
        <AuthFailure icon={IconLinkOff}>
          <AuthHeading
            focusOnMount
            body="Open the link from the email again, or send a new one. If you copied it, copy all of it."
          >
            This link doesn't work
          </AuthHeading>
          <SignInLink>Send a new link</SignInLink>
        </AuthFailure>
      );
    case 'invite-only':
      return (
        <AuthFailure icon={IconLock} footnote={false}>
          <AuthHeading focusOnMount body="Ask someone to invite you, then sign in with the address they invited.">
            Thrustq is invite-only for now
          </AuthHeading>
          <SignInLink>Use a different email</SignInLink>
        </AuthFailure>
      );
    default: {
      const pending = state.kind === 'reading' || state.pending;
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading body="You opened a sign-in link. Sign in to continue to Thrustq on this device.">
            Sign in to Thrustq
          </AuthHeading>
          <div aria-busy={pending} className="flex flex-col gap-16">
            <Button
              variant="primary"
              onClick={signIn}
              aria-disabled={pending}
              className="min-h-input w-full max-lg:h-44"
            >
              {state.kind === 'ready' && state.pending ? 'Signing in…' : 'Sign in'}
            </Button>
            {/* Always in the page, so a screen reader announces the message as it appears. */}
            <p role="alert" className="text-small text-danger-text empty:hidden">
              {state.kind === 'ready' ? state.error : undefined}
            </p>
          </div>
        </div>
      );
    }
  }
}
