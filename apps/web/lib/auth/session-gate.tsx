'use client';

import { type ReactNode, useEffect } from 'react';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { safeReportError } from '../report-error';

type Props = {
  /**
   * Asks the API who is signed in, through `api`. Its 401 is what redirects to sign-in. Define it outside the
   * component, or every render asks again. Defaults to `checkSession`.
   */
  check?: () => Promise<unknown>;
  /** For tests. Opens the start page for someone who is not in a workspace. */
  navigate?: (path: string) => void;
  children: ReactNode;
};

const replace = (path: string) => window.location.replace(path);

/** The answer of `GET /api/auth/me` for someone signed in but in no workspace. */
const hasNoWorkspace = (me: unknown) =>
  typeof me === 'object' && me !== null && 'workspace' in me && me.workspace === null;

/** `GET /api/auth/me`: a 401 sends the person to sign-in, back to this page afterwards (`redirectToSignIn`). */
export const checkSession = () => api('get', '/api/auth/me');

/**
 * Wraps the pages that need a session, so a signed-out visitor is sent to sign-in even by a page that loads
 * nothing else. Someone signed in but in no workspace goes to the start page, which has the first run (F1), so a
 * `returnTo` can't skip it. It renders its children at once: a local-first app opens from its local copy, also offline.
 * This is not access control. The API checks every request; the pages hold no data of their own.
 */
export function SessionGate({ check = checkSession, navigate = replace, children }: Props) {
  useEffect(() => {
    let active = true;
    check().then(
      (me) => {
        if (active && hasNoWorkspace(me)) navigate('/');
      },
      (error: unknown) => {
        // Signed out is handled by the client. Offline or a server error must not lock the person out.
        if (!(error instanceof ApiRequestError)) safeReportError(error);
      },
    );
    return () => {
      active = false;
    };
  }, [check, navigate]);
  return children;
}
