'use client';

import { useEffect, useRef, useState } from 'react';
import type { ApiData } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { endSession } from '../lib/auth/end-session';
import { signInRoute } from '../lib/auth/return-to';
import { checkSession } from '../lib/auth/session-gate';
import { safeReportError } from '../lib/report-error';
import { routes } from '../lib/routes';
import type { createWorkspace } from '../lib/workspace/create-workspace';
import { AuthHeading } from './auth-heading';
import { Button } from './button';
import { Delayed } from './delayed';
import { FirstRunLayout } from './first-run-layout';
import { SignInInviteOnly } from './sign-in-invite-only';
import { SignInLayout } from './sign-in-layout';
import { WorkspaceCreateForm } from './workspace-create-form';

type Me = ApiData<'get', '/api/auth/me'>;

type State =
  /** Asking who this is, or on the way to their workspace. */
  | { kind: 'checking' }
  /** No usable answer: offline or a server error. */
  | { kind: 'unreachable'; offline: boolean }
  | { kind: 'create'; email: string }
  | { kind: 'invite-only'; email: string };

type Props = {
  /** For tests. Asks who is signed in. */
  load?: () => Promise<Me>;
  /** For tests. A full page load with `replace`, so Back doesn't return to a screen that is done. */
  navigate?: (path: string) => void;
  /** For tests. */
  signOut?: () => Promise<boolean>;
  /** For tests. */
  create?: typeof createWorkspace;
};

const replace = (path: string) => window.location.replace(path);

/**
 * The start page, `/` (F1 steps 3 to 7). `GET /api/auth/me` decides: someone in a workspace goes on to My issues and
 * never sees anything else here; someone who may create one gets `[WS-CREATE]`; everyone else the invite-only state.
 * Signed out, the API client sends them to sign-in. Nothing is drawn until the answer is there, so no screen flashes.
 */
export function StartScreen({ load = checkSession, navigate = replace, signOut = endSession, create }: Props) {
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const [signOutError, setSignOutError] = useState<string>();
  const leaving = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks again after "Try again".
  useEffect(() => {
    let active = true;
    load().then(
      ({ user, workspace, canCreateWorkspace }) => {
        if (!active) return;
        if (workspace) navigate(routes.myIssues(workspace.slug));
        else setState({ kind: canCreateWorkspace ? 'create' : 'invite-only', email: user.email });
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

  async function changeEmail() {
    if (leaving.current) return;
    leaving.current = true;
    setSignOutError(undefined);
    if (await signOut()) {
      navigate(signInRoute);
      return;
    }
    leaving.current = false;
    setSignOutError("Couldn't sign out. Check your connection and try again.");
  }

  // Always in the page, so a screen reader announces the message as it appears.
  const signOutAlert = (
    <p role="alert" className="text-small text-danger-text empty:hidden">
      {signOutError}
    </p>
  );

  switch (state.kind) {
    case 'create':
      return (
        <FirstRunLayout email={state.email}>
          <div className="flex flex-col gap-24">
            <AuthHeading body="It starts with a team of the same name and its Triage project. You can rename the workspace later.">
              Name your workspace
            </AuthHeading>
            <WorkspaceCreateForm
              create={create}
              onCreated={navigate}
              onOpenWorkspace={() => navigate('/')}
              onInviteOnly={() => setState({ kind: 'invite-only', email: state.email })}
            />
            <div className="flex flex-col gap-8">
              {/* Pulled out by the text button's padding, so its label lines up with the column. */}
              <Button variant="text" onClick={changeEmail} className="-ml-12 self-start max-lg:h-44">
                Use a different email
              </Button>
              {signOutAlert}
            </div>
          </div>
        </FirstRunLayout>
      );
    case 'invite-only':
      return (
        <SignInLayout>
          <div className="flex flex-col gap-16">
            <SignInInviteOnly email={state.email} onChangeEmail={changeEmail} />
            {signOutAlert}
          </div>
        </SignInLayout>
      );
    case 'unreachable':
      return (
        <main className="flex min-h-dvh items-center justify-center bg-surface-bg p-16">
          <div role="alert" className="flex w-360 max-w-full flex-col items-center gap-16 text-center">
            <div className="flex flex-col gap-8">
              <h1 className="text-section text-text-primary">
                {state.offline ? "Can't reach Thrustq" : 'Something went wrong'}
              </h1>
              <p className="text-reading text-text-secondary">
                {state.offline ? 'Check your connection and try again.' : 'Wait a moment and try again.'}
              </p>
            </div>
            <Button
              className="max-lg:h-44"
              onClick={() => {
                setState({ kind: 'checking' });
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          </div>
        </main>
      );
    default:
      return (
        <main aria-busy className="flex min-h-dvh items-center justify-center bg-surface-bg">
          <h1 className="sr-only">Thrustq</h1>
          <Delayed>
            <p role="status" className="text-body text-text-secondary">
              Loading…
            </p>
          </Delayed>
        </main>
      );
  }
}
