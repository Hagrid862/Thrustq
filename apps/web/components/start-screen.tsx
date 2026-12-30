'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ApiData } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { discardedText, takeDiscarded } from '../lib/auth/forget-others';
import { checkSession } from '../lib/auth/session-gate';
import { prepareSignOut, signOut as signOutAndForget } from '../lib/auth/sign-out';
import { safeReportError } from '../lib/report-error';
import { createWorkspacePath, routes } from '../lib/routes';
import { lastWorkspaceId } from '../lib/sync/identity-hint';
import type { createWorkspace } from '../lib/workspace/create-workspace';
import { AuthHeading } from './auth-heading';
import { Button } from './button';
import { Delayed } from './delayed';
import { FirstRunLayout } from './first-run-layout';
import { FormMessage } from './form-message';
import { SignInInviteOnly } from './sign-in-invite-only';
import { SignInLayout } from './sign-in-layout';
import { StandalonePage } from './standalone-page';
import { useSignOut } from './use-sign-out';
import { WorkspaceCreateForm } from './workspace-create-form';

type Me = ApiData<'get', '/api/auth/me'>;

type State =
  /** Asking who this is, or on the way to their workspace. */
  | { kind: 'checking' }
  /** No usable answer: offline or a server error. */
  | { kind: 'unreachable'; offline: boolean }
  /** `another`: they are in a workspace already, and asked for one more (#716). */
  | { kind: 'create'; email: string; another: boolean }
  | { kind: 'invite-only'; email: string };

type Props = {
  /** For tests. Asks who is signed in. */
  load?: () => Promise<Me>;
  /** For tests. A full page load with `replace`, so Back doesn't return to a screen that is done. */
  navigate?: (path: string) => void;
  /** For tests. Counts what signing out would lose (`prepareSignOut`). */
  prepare?: typeof prepareSignOut;
  /** For tests. Deletes what is local, ends the session and opens sign-in (`signOut`). */
  signOut?: typeof signOutAndForget;
  /** For tests. */
  create?: typeof createWorkspace;
};

const replace = (path: string) => window.location.replace(path);

/**
 * The start page, `/` (F1 steps 3 to 7). `GET /api/auth/me` decides: someone in a workspace goes on to My issues (of the
 * one opened last, #716); someone in none who may create one gets `[WS-CREATE]`; everyone else the invite-only state.
 * At `createWorkspacePath`, someone who has a workspace and may make another gets the form too.
 * Signed out, the API client sends them to sign-in. Nothing is drawn until the answer is there, so no screen flashes.
 */
export function StartScreen({
  load = checkSession,
  navigate = replace,
  prepare = prepareSignOut,
  signOut = signOutAndForget,
  create,
}: Props) {
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const [discarded, setDiscarded] = useState(0);
  // The same sign-out as in the workspace menu (F21): nothing of this person stays for the next one.
  const { start: changeEmail, dialog } = useSignOut({
    prepare,
    perform: (engine) => signOut(engine, { navigate }),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks again after "Try again".
  useEffect(() => {
    let active = true;
    load().then(
      ({ user, workspace, workspaces, canCreateWorkspace }) => {
        if (!active) return;
        // The workspace opened last on this device (#716), else the one joined first.
        const last = lastWorkspaceId(user.id);
        const open = workspaces.find(({ id }) => id === last) ?? workspace;
        const asked = createWorkspacePath === `/${window.location.search}`;
        if (open && !(asked && canCreateWorkspace)) {
          navigate(routes.myIssues(open.slug));
          return;
        }
        const count = takeDiscarded();
        if (count > 0) setDiscarded(count);
        if (!canCreateWorkspace) setState({ kind: 'invite-only', email: user.email });
        else setState({ kind: 'create', email: user.email, another: Boolean(open) });
      },
      (error: unknown) => {
        if (!active) return;
        const code = error instanceof ApiRequestError ? error.code : undefined;
        // The client is already on the way to sign-in.
        if (code === 'unauthorized') return;
        if (code === undefined) safeReportError(error);
        setState({ kind: 'unreachable', offline: code === 'network_error' });
      },
    );
    return () => {
      active = false;
    };
  }, [load, navigate, attempt]);

  // Always in the page, so a screen reader announces the message as it appears.
  const lost = (gap: 2 | 4) => <FormMessage gap={gap}>{discarded > 0 && discardedText(discarded)}</FormMessage>;

  switch (state.kind) {
    case 'create':
      return (
        <FirstRunLayout email={state.email}>
          <div className="flex flex-col gap-6">
            <AuthHeading
              body={
                state.another
                  ? 'It gets a team of the same name and its Triage project. Its people, issues and settings are separate from your other workspaces.'
                  : 'It starts with a team of the same name and its Triage project. You can rename the workspace later.'
              }
            >
              {state.another ? 'Create a workspace' : 'Name your workspace'}
            </AuthHeading>
            <WorkspaceCreateForm
              create={create}
              onCreated={navigate}
              onInviteOnly={() =>
                state.another ? navigate('/') : setState({ kind: 'invite-only', email: state.email })
              }
            />
            <div className="flex flex-col gap-2">
              {state.another ? (
                <Link
                  href="/"
                  className="self-start rounded-xs text-small text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid max-lg:flex max-lg:h-11 max-lg:items-center"
                >
                  Cancel
                </Link>
              ) : (
                // Pulled out by the text button's padding, so its label lines up with the column.
                <Button variant="text" onClick={changeEmail} className="-ml-3 self-start max-lg:h-11">
                  Use a different email
                </Button>
              )}
              {lost(2)}
            </div>
          </div>
          {dialog}
        </FirstRunLayout>
      );
    case 'invite-only':
      return (
        <SignInLayout>
          <div className="flex flex-col gap-4">
            <SignInInviteOnly email={state.email} onChangeEmail={changeEmail} />
            {lost(4)}
          </div>
          {dialog}
        </SignInLayout>
      );
    case 'unreachable':
      return (
        <StandalonePage>
          <div role="alert" className="flex flex-col items-center gap-6 text-center">
            <div className="flex flex-col gap-2">
              <h1 className="text-section text-text-primary">
                {state.offline ? "Can't reach Thrustq" : 'Something went wrong'}
              </h1>
              <p className="text-reading text-text-secondary">
                {state.offline ? 'Check your connection and try again.' : 'Wait a moment and try again.'}
              </p>
            </div>
            <Button
              size="large"
              className="w-full"
              onClick={() => {
                setState({ kind: 'checking' });
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          </div>
        </StandalonePage>
      );
    default:
      return (
        <main aria-busy className="flex min-h-dvh items-center justify-center bg-surface-bg">
          <h1 className="sr-only">Thrustq</h1>
          <Delayed>
            <p
              role="status"
              className="text-body text-text-secondary transition-opacity duration-(--lurt-duration-slow) starting:opacity-0"
            >
              Loading…
            </p>
          </Delayed>
        </main>
      );
  }
}
