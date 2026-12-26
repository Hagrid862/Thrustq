'use client';

import { IconLinkOff } from '@tabler/icons-react';
import type { NotificationType } from '@thrustq/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import {
  type UnsubscribeOutcome,
  unsubscribeMessage,
  unsubscribe as unsubscribeNow,
  unsubscribeScopeOfToken,
  unsubscribeTokenFromHash,
} from '../lib/notification/unsubscribe';
import { AuthFailure } from './auth-failure';
import { AuthHeading } from './auth-heading';
import { Button, buttonBase, buttonTones } from './button';

type State =
  /** Before the fragment is read (the server render and the first paint). */
  | { kind: 'reading' }
  | { kind: 'ready'; token: string; pending: boolean; error?: string }
  | { kind: 'done'; scope: NotificationType | 'all' }
  | { kind: 'invalid-link' };

type Props = {
  /** For tests. */
  send?: typeof unsubscribeNow;
};

/** What the email was about, in the words of the digest's links. */
const typeWords: Record<NotificationType, string> = {
  assigned: 'issues assigned to you',
  mentioned: 'mentions',
  commented: 'comments',
  status_changed: 'status changes',
  reacted: 'reactions',
  reminder: 'your reminders',
  due_soon: 'due dates',
  initiative_updated: 'initiative updates',
};

const what = (scope: NotificationType | 'all') =>
  scope === 'all' ? 'notification emails' : `emails about ${typeWords[scope]}`;

function HomeLink({ children }: { children: string }) {
  return (
    <Link
      href="/"
      className={cx(buttonBase, 'h-button min-h-input w-full px-12 max-lg:h-44', buttonTones.primary.enabled)}
    >
      {children}
    </Link>
  );
}

/**
 * `/unsubscribe#token=…` (#445, P11): the page the unsubscribe links of the notification email open. Opening it changes
 * nothing, because mail scanners follow links; only the button POSTs the token. The token is in the fragment, which no
 * request and no `Referer` carries, and once read it is taken out of the address. No sign-in: the link is the proof.
 * Turning a switch off here is the same as turning it off in the notification preferences, which the person can use to
 * turn it on again.
 */
export function NotificationUnsubscribe({ send = unsubscribeNow }: Props) {
  const [state, setState] = useState<State>({ kind: 'reading' });
  const sending = useRef(false);
  // What the first read of the fragment found: React runs effects twice in development (StrictMode), and the second run
  // must not read the address the first one emptied.
  const link = useRef<{ token: string | undefined }>(null);

  useEffect(() => {
    link.current ??= { token: unsubscribeTokenFromHash(window.location.hash) };
    const { token } = link.current;
    if (window.location.hash) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', `${pathname}${search}`);
    }
    setState(token ? { kind: 'ready', token, pending: false } : { kind: 'invalid-link' });
  }, []);

  async function turnOff() {
    if (state.kind !== 'ready' || sending.current) return;
    sending.current = true;
    const { token } = state;
    setState({ kind: 'ready', token, pending: true });
    const outcome: UnsubscribeOutcome = await send(token);
    sending.current = false;
    switch (outcome.kind) {
      case 'done':
        setState({ kind: 'done', scope: unsubscribeScopeOfToken(token) });
        return;
      case 'unknown-link':
        setState({ kind: 'invalid-link' });
        return;
      default:
        setState({ kind: 'ready', token, pending: false, error: unsubscribeMessage(outcome) });
    }
  }

  switch (state.kind) {
    case 'invalid-link':
      return (
        <AuthFailure icon={IconLinkOff}>
          <AuthHeading
            focusOnMount
            body="Open the link from the email again. If you copied it, copy all of it. You can also change your emails in the notification preferences."
          >
            This link doesn't work
          </AuthHeading>
          <HomeLink>Open Thrustq</HomeLink>
        </AuthFailure>
      );
    case 'done':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading focusOnMount body="You can turn them back on in your notification preferences.">
            {`You won't get ${what(state.scope)} any more`}
          </AuthHeading>
          <HomeLink>Open Thrustq</HomeLink>
        </div>
      );
    default: {
      const pending = state.kind === 'reading' || state.pending;
      const scope = state.kind === 'ready' ? unsubscribeScopeOfToken(state.token) : 'all';
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading body="Your notifications stay in Thrustq. Only the emails stop. This takes one click, and you don't need to sign in.">
            {`Stop ${what(scope)}?`}
          </AuthHeading>
          <div aria-busy={pending} className="flex flex-col gap-16">
            <Button
              variant="primary"
              onClick={turnOff}
              aria-disabled={pending}
              className="min-h-input w-full max-lg:h-44"
            >
              {state.kind === 'ready' && state.pending ? 'Turning off…' : 'Turn off these emails'}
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
