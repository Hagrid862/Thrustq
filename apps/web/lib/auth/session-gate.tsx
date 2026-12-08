'use client';

import { type ReactNode, useEffect } from 'react';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { safeReportError } from '../report-error';

type Props = {
  /**
   * Asks the API who is signed in, through `api`. Its 401 is what redirects, so the gate never decides anything
   * itself. Define it outside the component, or every render asks again. Defaults to `checkSession`.
   */
  check?: () => Promise<unknown>;
  children: ReactNode;
};

/** `GET /api/auth/me`: a 401 sends the person to sign-in, back to this page afterwards (`redirectToSignIn`). */
export const checkSession = () => api('get', '/api/auth/me');

/**
 * Wraps the pages that need a session, so a signed-out visitor is sent to sign-in even by a page that loads
 * nothing else. It renders its children at once: a local-first app opens from its local copy, also offline.
 * This is not access control. The API checks every request; the pages hold no data of their own.
 */
export function SessionGate({ check = checkSession, children }: Props) {
  useEffect(() => {
    check().catch((error: unknown) => {
      // Signed out is handled by the client. Offline or a server error must not lock the person out.
      if (!(error instanceof ApiRequestError)) safeReportError(error);
    });
  }, [check]);
  return children;
}
