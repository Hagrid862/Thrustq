'use client';

import { cn } from '@lurtia/lurt';
import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { signInRoute } from '../lib/auth/return-to';
import {
  confirmWithToken,
  describeLink,
  type SignInLinkOutcome,
  signInConfirmMessage,
  tokenFromHash,
} from '../lib/auth/sign-in-confirm';
import { AuthHeading } from './auth-heading';
import { Button, buttonClass } from './button';
import { FormMessage } from './form-message';
import { StepSwap } from './step-swap';

type State =
  /** Before the fragment is read (the server render and the first paint), and while the link is asked about. */
  | { kind: 'reading' }
  /** The link couldn't be asked about: no button signs in before the account is known. */
  | { kind: 'unknown'; token: string; message: string }
  | { kind: 'ready'; token: string; email: string; signedInAs: string | null; pending: boolean; error?: string }
  | { kind: 'expired' }
  | { kind: 'invalid-link' }
  | { kind: 'invite-only' };

type Props = {
  /** For tests. */
  confirm?: typeof confirmWithToken;
  /** For tests. */
  describe?: typeof describeLink;
  /** For tests. A full page load with `replace`, like `SignInScreen`'s. */
  navigate?: (path: string) => void;
};

const replace = (path: string) => window.location.replace(path);

function stateOf(token: string, link: SignInLinkOutcome): State {
  switch (link.kind) {
    case 'valid':
      return { kind: 'ready', token, email: link.email, signedInAs: link.signedInAs, pending: false };
    case 'unknown':
      return { kind: 'unknown', token, message: link.message };
    default:
      return { kind: link.kind };
  }
}

/** An address inside a sentence: a long one wraps. */
function Address({ children }: { children: string }) {
  return <strong className="break-all font-medium text-text-primary">{children}</strong>;
}

/** Back to `[SIGNIN]`: it navigates, so it is a link that looks like the primary button. */
function SignInLink({ children }: { children: string }) {
  return (
    <Link href={signInRoute} className={cn(buttonClass('primary', 'large'), 'w-full')}>
      {children}
    </Link>
  );
}

/**
 * `[SIGNIN-CONFIRM]` (F1, ADR 0003): the page the magic link opens. Opening it signs nobody in, because mail scanners
 * follow links; only the button POSTs the token. It first asks whose the link is and names that address, and when this
 * browser is signed in to another account it says so: a link someone else sent never changes the account unnoticed.
 * The token is in the fragment (`#token=…`), which no request
 * and no `Referer` carries; once read it is also taken out of the address and the history entry, so it stays in this
 * page's memory only. Signed in, the page opens the API's `redirectPath` (checked with `safeReturnTo`) or the start
 * page. An expired or used link, a broken one and invite-only lead back to `[SIGNIN]`.
 */
export function SignInConfirm({ confirm = confirmWithToken, describe = describeLink, navigate = replace }: Props) {
  const [state, setState] = useState<State>({ kind: 'reading' });
  const sending = useRef(false);
  // What the first read of the fragment found. The effect takes the token out of the address, and React runs effects
  // twice in development (StrictMode): the second run must not read the empty address and call the link broken.
  const link = useRef<{ token: string | undefined; asked?: Promise<SignInLinkOutcome> }>(null);

  useEffect(() => {
    link.current ??= { token: tokenFromHash(window.location.hash) };
    const read = link.current;
    const { token } = read;
    if (window.location.hash) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', `${pathname}${search}`);
    }
    if (!token) {
      setState({ kind: 'invalid-link' });
      return;
    }
    let active = true;
    // Asked once, however often the effect runs.
    read.asked ??= describe(token);
    read.asked.then((answer) => active && setState(stateOf(token, answer)));
    return () => {
      active = false;
    };
  }, [describe]);

  async function askAgain() {
    if (state.kind !== 'unknown') return;
    const { token } = state;
    setState({ kind: 'reading' });
    setState(stateOf(token, await describe(token)));
  }

  async function signIn() {
    if (state.kind !== 'ready' || sending.current) return;
    sending.current = true;
    const ready = { ...state, error: undefined };
    const { token } = ready;
    setState({ ...ready, pending: true });
    // Only after the page said which account is left.
    const outcome = await confirm(token, ready.signedInAs !== null);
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
      // Signed in to another account since the page asked: say so before anything changes.
      case 'other-account':
        setState({ ...ready, email: outcome.email, signedInAs: outcome.signedInAs, pending: false });
        return;
      default:
        setState({ ...ready, pending: false, error: signInConfirmMessage(outcome) });
    }
  }

  const screen = () => {
    switch (state.kind) {
      case 'expired':
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading
              focusOnMount
              body={`Send a new one to sign in. A sign-in link works once, for ${SIGN_IN_EXPIRES_IN_MINUTES} minutes.`}
            >
              This link has expired
            </AuthHeading>
            <SignInLink>Send a new link</SignInLink>
          </div>
        );
      case 'invalid-link':
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading
              focusOnMount
              body="Open the link from the email again, or send a new one. If you copied it, copy all of it."
            >
              This link doesn't work
            </AuthHeading>
            <SignInLink>Send a new link</SignInLink>
          </div>
        );
      case 'invite-only':
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading focusOnMount body="Ask someone to invite you, then sign in with the address they invited.">
              Thrustq is invite-only for now
            </AuthHeading>
            <SignInLink>Use a different email</SignInLink>
          </div>
        );
      case 'unknown':
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading body="You opened a sign-in link.">Sign in to Thrustq</AuthHeading>
            <div className="flex flex-col gap-4">
              <Button variant="primary" size="large" onClick={askAgain} className="w-full">
                Try again
              </Button>
              <FormMessage>{state.message}</FormMessage>
            </div>
          </div>
        );
      default: {
        const ready = state.kind === 'ready' ? state : undefined;
        const pending = !ready || ready.pending;
        const other = ready?.signedInAs;
        const idle = other ? 'Switch account' : 'Sign in';
        return (
          <div className="flex flex-col gap-6">
            <AuthHeading
              key={other ?? ''}
              focusOnMount={Boolean(other)}
              body={
                !ready ? (
                  'You opened a sign-in link.'
                ) : other ? (
                  <>
                    You are signed in as <Address>{other}</Address>. This link signs you in as{' '}
                    <Address>{ready.email}</Address>. Switching signs you out of the first account in this browser and
                    removes its data here, including changes that haven't been sent yet.
                  </>
                ) : (
                  <>
                    You opened a sign-in link for <Address>{ready.email}</Address>. Sign in to continue on this device.
                  </>
                )
              }
            >
              {other ? 'Switch account?' : 'Sign in to Thrustq'}
            </AuthHeading>
            <div aria-busy={pending} className="flex flex-col gap-4">
              <Button variant="primary" size="large" onClick={signIn} aria-disabled={pending} className="w-full">
                {ready?.pending ? 'Signing in…' : idle}
              </Button>
              {other && (
                <Link href="/" className={cn(buttonClass('secondary', 'large'), 'w-full')}>
                  Stay signed in
                </Link>
              )}
              <FormMessage>{ready?.error}</FormMessage>
            </div>
          </div>
        );
      }
    }
  };

  // Reading the link is the same step as the button it leads to.
  return (
    <StepSwap step={state.kind === 'reading' || state.kind === 'unknown' ? 'ready' : state.kind}>{screen()}</StepSwap>
  );
}
