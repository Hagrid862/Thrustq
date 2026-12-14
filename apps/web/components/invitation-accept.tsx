'use client';

import { INVITATION_EXPIRES_IN_DAYS, type InvitationDetails } from '@thrustq/shared';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { signInPath } from '../lib/auth/return-to';
import { formatWait } from '../lib/auth/sign-in-request';
import { signOut as signOutNow } from '../lib/auth/sign-out';
import { cx } from '../lib/cx';
import {
  type AcceptOutcome,
  acceptInvitation,
  type LookupOutcome,
  landingPath,
  lookupInvitation,
  type Trouble,
  type Visitor,
  whoIsLooking,
} from '../lib/invitation/accept';
import {
  forgetInvitationToken,
  invitationTokenFromHash,
  invitePath,
  readInvitationToken,
  rememberInvitationToken,
} from '../lib/invitation/pending';
import { routes } from '../lib/routes';
import { AuthBrandPanel } from './auth-brand-panel';
import { AuthHeading } from './auth-heading';
import { AuthLayout } from './auth-layout';
import { Button, buttonBase, buttonTones } from './button';
import { InvitationDetailsCard } from './invitation-details-card';
import { InvitationPreview } from './invitation-preview';
import { signInHeadline } from './sign-in-layout';
import { useSignOut } from './use-sign-out';

type SignOutOptions = NonNullable<Parameters<typeof useSignOut>[0]>;

type Dead = 'expired' | 'revoked' | 'used';

type State =
  /** Before the fragment is read (the server render and the first paint). */
  | { kind: 'reading' }
  /** The link has no token, or no invitation has it. */
  | { kind: 'unknown-link' }
  /** The lookup got no usable answer: offline, a limit, a server error. The token is kept, so Try again works. */
  | { kind: 'trouble'; trouble: Exclude<Trouble, { kind: 'unknown-link' }> }
  /** An invitation that can't be accepted any more. */
  | { kind: 'dead'; why: Dead; visitor: Visitor | undefined }
  /** An invitation a person can see: acceptable, for another account, or blocked by D19. */
  | {
      kind: 'pending' | 'wrong-account' | 'blocked';
      invitation: InvitationDetails;
      visitor: Visitor | undefined;
      /** Accept is running. */
      busy: boolean;
      error?: string;
    };

type Props = {
  /** For tests. */
  lookup?: typeof lookupInvitation;
  accept?: typeof acceptInvitation;
  whoami?: typeof whoIsLooking;
  /** For tests. A full page load with `replace`: after accepting, the app starts for a person it has no copy for. */
  navigate?: (path: string) => void;
  /** For tests: `useSignOut`'s own. */
  prepare?: SignOutOptions['prepare'];
  perform?: SignOutOptions['perform'];
};

const replace = (path: string) => window.location.replace(path);

/** Opens another page: it navigates, so it is a link that looks like a button, 44 px on phones. */
function ButtonLink({ href, variant, children }: { href: string; variant: 'primary' | 'secondary'; children: string }) {
  return (
    <Link
      href={href}
      className={cx(
        buttonBase,
        'h-button w-full px-12 max-lg:h-44',
        buttonTones[variant].enabled,
        variant === 'secondary' && 'border border-border-strong',
      )}
    >
      {children}
    </Link>
  );
}

function troubleMessage(trouble: Trouble): string {
  switch (trouble.kind) {
    case 'rate-limited':
      return trouble.retryAfterSeconds === undefined
        ? 'Too many tries. Wait a few minutes and try again.'
        : `Too many tries. Try again in ${formatWait(trouble.retryAfterSeconds)}.`;
    case 'offline':
      return "Can't reach Thrustq. Check your connection and try again.";
    default:
      return 'Something went wrong. Try again.';
  }
}

const deadReasons: Record<Dead, string> = {
  expired: `Invitations work for ${INVITATION_EXPIRES_IN_DAYS} days, and this one has run out.`,
  revoked: 'The owner withdrew this invitation.',
  used: 'This link was already used. A link works for one person only.',
};

/** Who invited, in a sentence: the name when the inviter has one. */
const inviterName = ({ invitedBy }: InvitationDetails) => invitedBy.name ?? invitedBy.email;

/** What the invitation is to, for the lead: "the Web team", "the Web project", "Acme". */
function scopeText({ team, project, workspace }: InvitationDetails): string {
  if (project) return `the ${project.name} project in ${workspace.name}`;
  if (team) return `the ${team.name} team in ${workspace.name}`;
  return workspace.name;
}

/**
 * `[INVITE-ACCEPT]` (F3): the page an invitation link opens, `/invite#token=…`. It reads the token from the fragment,
 * takes it out of the address and keeps it in this browser (`lib/invitation/pending.ts`), looks the invitation up
 * (public) and asks who is signed in, then shows one of its states:
 *
 * - **valid**: the details card and Accept. Signed out, the button is "Sign in to accept": sign-in carries the
 *   invitation (the token goes with the sign-in request) and leads back here.
 * - **wrong account**: an email invitation for another address (D18): "Sign out and use the invited address".
 * - **blocked**: a member of another workspace (D19): one workspace per person; only "Go to My issues".
 * - **expired, revoked, used**: "Ask the owner for a new invitation". A used link opened by someone who is already in
 *   a workspace goes to the app instead: a repeat accept by the same person answers `used`, and is no error.
 *
 * Opening the page changes nothing: only the Accept button accepts.
 */
export function InvitationAccept({
  lookup = lookupInvitation,
  accept = acceptInvitation,
  whoami = whoIsLooking,
  navigate = replace,
  prepare,
  perform,
}: Props) {
  const [state, setState] = useState<State>({ kind: 'reading' });
  const [token, setToken] = useState<string>();
  const accepting = useRef(false);
  // What the first read of the fragment found. The effect takes the token out of the address, and React runs effects
  // twice in development (StrictMode): the second run must not read the empty address and call the link broken.
  const link = useRef<{ token: string | undefined }>(null);
  // Signing out opens sign-in with this page as `returnTo`; the kept token leads back to the invitation.
  const signOut = useSignOut({
    prepare,
    perform: perform ?? ((engine) => signOutNow(engine, { navigate: () => navigate(signInPath(invitePath)) })),
  });

  // The fragment is read once, on the first render of the page; `show` only uses `navigate` and state setters.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a prop changing must not look the invitation up again
  useEffect(() => {
    // A fragment decides alone: one that holds no valid token is a link cut off or edited, not a return from sign-in,
    // and must not open an older invitation kept in this browser. Without a fragment the kept token is the way back.
    const fromLink = window.location.hash !== '';
    link.current ??= {
      token: fromLink ? invitationTokenFromHash(window.location.hash) : readInvitationToken(),
    };
    const found = link.current.token;
    if (window.location.hash) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', `${pathname}${search}`);
    }
    if (!found) {
      setState({ kind: 'unknown-link' });
      return;
    }
    // Only a token from the link starts the kept one's clock; one read back from storage keeps its own.
    if (fromLink) rememberInvitationToken(found);
    setToken(found);
    let active = true;
    Promise.all([lookup(found), whoami()]).then(([outcome, visitor]) => {
      if (active) show(outcome, visitor);
    });
    return () => {
      active = false;
    };
  }, []);

  /** Where a lookup leaves the page. */
  function show(outcome: LookupOutcome, visitor: Visitor | undefined) {
    switch (outcome.kind) {
      case 'pending':
      case 'wrong-account':
      case 'blocked':
        // A blocked invitation can't be used while the person stays in their workspace; the others still can.
        if (outcome.kind === 'blocked') forgetInvitationToken();
        setState({ kind: outcome.kind, invitation: outcome.invitation, visitor, busy: false });
        return;
      case 'expired':
      case 'revoked':
      case 'used':
        forgetInvitationToken();
        // A repeat accept by the person who joined answers `used`: they are in a workspace, so open it.
        if (outcome.kind === 'used' && visitor?.signedIn && visitor.workspace) {
          navigate(routes.myIssues(visitor.workspace.slug));
          return;
        }
        setState({ kind: 'dead', why: outcome.kind, visitor });
        return;
      case 'unknown-link':
        forgetInvitationToken();
        setState({ kind: 'unknown-link' });
        return;
      default:
        setState({ kind: 'trouble', trouble: outcome });
    }
  }

  async function retry() {
    if (!token) return;
    setState({ kind: 'reading' });
    const [outcome, visitor] = await Promise.all([lookup(token), whoami()]);
    show(outcome, visitor);
  }

  async function acceptNow() {
    if (state.kind !== 'pending' || !token || accepting.current) return;
    accepting.current = true;
    const { invitation, visitor } = state;
    setState({ ...state, busy: true, error: undefined });
    const outcome: AcceptOutcome = await accept(token);
    switch (outcome.kind) {
      case 'accepted':
        forgetInvitationToken();
        // Stays busy: the next page loads in place of this one.
        navigate(landingPath(invitation, outcome));
        return;
      case 'signed-out':
        navigate(signInPath(invitePath));
        return;
      case 'used': {
        // Twice in a row (a double click in two tabs, a retry after a lost answer): if the person is the member now,
        // they belong in the app, not on an error.
        const now = await whoami();
        accepting.current = false;
        show({ kind: 'used' }, now);
        return;
      }
      case 'expired':
      case 'revoked':
        accepting.current = false;
        show(outcome, visitor);
        return;
      case 'wrong-account':
      case 'blocked':
        accepting.current = false;
        setState({ kind: outcome.kind, invitation, visitor, busy: false });
        if (outcome.kind === 'blocked') forgetInvitationToken();
        return;
      case 'unknown-link':
        accepting.current = false;
        show(outcome, visitor);
        return;
      default:
        accepting.current = false;
        setState({ kind: 'pending', invitation, visitor, busy: false, error: troubleMessage(outcome) });
    }
  }

  const workspaceName =
    state.kind === 'pending' || state.kind === 'wrong-account' || state.kind === 'blocked'
      ? state.invitation.workspace.name
      : undefined;

  return (
    <AuthLayout
      heroHeadline={signInHeadline}
      footer={`An invitation works for ${INVITATION_EXPIRES_IN_DAYS} days, and a link for one person.`}
      panel={
        <AuthBrandPanel
          className="flex-1"
          changelog="Invited people join with one email, no password"
          headline={signInHeadline}
          body="Thrustq keeps your team's issues on this device, so every view opens at once and keeps working offline."
          preview={<InvitationPreview workspaceName={workspaceName} />}
        />
      }
    >
      <Screen state={state} onAccept={acceptNow} onRetry={retry} onSignOut={signOut.start} />
      {signOut.dialog}
    </AuthLayout>
  );
}

type ScreenProps = { state: State; onAccept: () => void; onRetry: () => void; onSignOut: () => void };

function Screen({ state, onAccept, onRetry, onSignOut }: ScreenProps): ReactNode {
  switch (state.kind) {
    case 'reading':
      return (
        <div aria-busy className="flex flex-col gap-24">
          <AuthHeading body="One moment.">Opening your invitation</AuthHeading>
        </div>
      );
    case 'unknown-link':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading
            focusOnMount
            body="Open the link from the invitation email again. If you copied it, copy all of it. Otherwise ask the owner for a new invitation."
          >
            This link doesn't work
          </AuthHeading>
          <ButtonLink href={signInPath()} variant="primary">
            Go to sign in
          </ButtonLink>
        </div>
      );
    case 'trouble':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading focusOnMount body={troubleMessage(state.trouble)}>
            Couldn't open the invitation
          </AuthHeading>
          <Button variant="primary" onClick={onRetry} className="w-full max-lg:h-44">
            Try again
          </Button>
        </div>
      );
    case 'dead':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading focusOnMount body={`${deadReasons[state.why]} Ask the owner for a new invitation.`}>
            This invitation can't be used
          </AuthHeading>
          {state.visitor?.signedIn ? (
            <ButtonLink href="/" variant="primary">
              Go to Thrustq
            </ButtonLink>
          ) : (
            <ButtonLink href={signInPath()} variant="primary">
              Sign in
            </ButtonLink>
          )}
        </div>
      );
    case 'blocked':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading
            focusOnMount
            body="Thrustq allows one workspace per person. Leave your current workspace first, then open this link again."
          >
            You're already in a workspace
          </AuthHeading>
          <InvitationDetailsCard invitation={state.invitation} />
          <ButtonLink
            href={
              state.visitor?.signedIn && state.visitor.workspace ? routes.myIssues(state.visitor.workspace.slug) : '/'
            }
            variant="primary"
          >
            Go to My issues
          </ButtonLink>
        </div>
      );
    case 'wrong-account':
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading
            focusOnMount
            body={
              <>
                This invitation was sent to {state.invitation.emailHint ?? 'another address'}
                {state.visitor?.signedIn && (
                  <>
                    , and you're signed in as <span className="break-all text-text-primary">{state.visitor.email}</span>
                  </>
                )}
                . Sign in with the invited address to join {state.invitation.workspace.name}.
              </>
            }
          >
            This invitation is for another account
          </AuthHeading>
          <InvitationDetailsCard invitation={state.invitation} />
          <Button variant="primary" onClick={onSignOut} className="w-full max-lg:h-44">
            Sign out and use the invited address
          </Button>
        </div>
      );
    default: {
      const { invitation, visitor } = state;
      const signedIn = visitor?.signedIn === true;
      return (
        <div className="flex flex-col gap-24">
          <AuthHeading
            focusOnMount
            body={
              <>
                {inviterName(invitation)} invited you to {scopeText(invitation)}.
                {!signedIn && invitation.emailHint && ` Sign in with ${invitation.emailHint}.`}
              </>
            }
          >
            {`Join ${invitation.workspace.name}`}
          </AuthHeading>
          <InvitationDetailsCard invitation={invitation} />
          <div aria-busy={state.busy} className="flex flex-col gap-16">
            {visitor && !signedIn ? (
              <ButtonLink href={signInPath(invitePath)} variant="primary">
                Sign in to accept
              </ButtonLink>
            ) : (
              <Button variant="primary" onClick={onAccept} aria-disabled={state.busy} className="w-full max-lg:h-44">
                {state.busy ? 'Joining…' : 'Accept invitation'}
              </Button>
            )}
            {/* Always in the page, so a screen reader announces the message as it appears. */}
            <p role="alert" className="text-small text-danger-text empty:hidden">
              {state.error}
            </p>
          </div>
        </div>
      );
    }
  }
}
