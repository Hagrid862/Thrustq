'use client';

import { type ReactNode, useEffect } from 'react';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { registerShellWorker } from '../offline/register';
import { pushOwner } from '../push/owner';
import { safeReportError } from '../report-error';
import { askAndForgetOthers, tellDiscarded } from './forget-others';
import { signInRoute } from './return-to';
import { retryPendingSignOut } from './sign-out';
import { onSignedOutElsewhere } from './sign-out-state';

type Props = {
  /**
   * Asks the API who is signed in, through `api`. Its 401 is what redirects to sign-in. Define it outside the
   * component, or every render asks again. Defaults to `checkSession`.
   */
  check?: () => Promise<unknown>;
  /** For tests. Opens the start page for someone who is not in a workspace, and sign-in after a sign-out in another tab. */
  navigate?: (path: string) => void;
  /** For tests. Starts the offline shell (#457) for a confirmed session. Defaults to `registerShellWorker`. */
  keepShell?: () => unknown;
  /** For tests. Keeps this browser's web push (#704) with the confirmed session. Defaults to `refreshPush`. */
  keepPush?: (userId: string) => unknown;
  children: ReactNode;
};

const replace = (path: string) => window.location.replace(path);

/** The answer of `GET /api/auth/me` for someone signed in but in no workspace. */
const hasNoWorkspace = (me: unknown) =>
  typeof me === 'object' && me !== null && 'workspace' in me && me.workspace === null;

/** The person of the answer of `GET /api/auth/me`. */
const userIdOf = (me: unknown) => (me as { user?: { id?: string } } | null)?.user?.id;

/** Only a browser with push on loads the code for it. */
function keepPushCurrent(userId: string) {
  if (pushOwner()) void import('../push/push').then((push) => push.refreshPush(userId));
}

/**
 * `GET /api/auth/me`: a 401 sends the person to sign-in, back to this page afterwards (`redirectToSignIn`). A session
 * an offline sign-out couldn't revoke is revoked first (`retryPendingSignOut`), so the answer is that 401. An answer
 * deletes what this browser keeps of anyone else (`forgetOthers`) before it is returned.
 */
export async function checkSession() {
  await retryPendingSignOut();
  return askAndForgetOthers(() => api('get', '/api/auth/me'));
}

/**
 * Wraps the pages that need a session, so a signed-out visitor is sent to sign-in even by a page that loads
 * nothing else. Someone signed in but in no workspace goes to the start page, which has the first run (F1), so a
 * `returnTo` can't skip it. It renders its children at once: a local-first app opens from its local copy, also offline.
 * A sign-out in another tab of this browser sends this one to sign-in too (F21). Once the session is confirmed it
 * starts the shell worker, which keeps the app for a reload without the network (#457).
 * This is not access control. The API checks every request; the pages hold no data of their own.
 */
export function SessionGate({
  check = checkSession,
  navigate = replace,
  keepShell = registerShellWorker,
  keepPush = keepPushCurrent,
  children,
}: Props) {
  useEffect(() => {
    let active = true;
    check().then(
      (me) => {
        if (!active) return;
        if (hasNoWorkspace(me)) return navigate('/');
        // What was deleted here unsent, by this check or before the page that led here.
        tellDiscarded();
        // Signed in, in a workspace: from now on a reload opens this app without the network (#457).
        keepShell();
        const userId = userIdOf(me);
        if (userId) keepPush(userId);
      },
      (error: unknown) => {
        // Signed out is handled by the client. Offline or a server error must not lock the person out.
        if (!(error instanceof ApiRequestError)) safeReportError(error);
      },
    );
    return () => {
      active = false;
    };
  }, [check, navigate, keepShell, keepPush]);

  // Signed out in another tab: this tab's copy is deleted under it, so leave at once instead of at the next request.
  useEffect(() => onSignedOutElsewhere(() => navigate(signInRoute)), [navigate]);
  return children;
}
