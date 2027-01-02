import type {
  ApiToken,
  CreateApiTokenResult,
  CurrentUser,
  CurrentUserWorkspace,
  SignInConfirmResult,
  SignInRequestResult,
} from '@thrustq/shared';
import { ApiError, apiRequest } from '../api/client';
import type { Session } from './session-storage';

/** A year, the longest a token may live. */
export const TOKEN_DAYS = 365;

/** Throws when nothing at the address answers as a Thrustq API. */
export async function checkInstance(baseUrl: string): Promise<void> {
  const health = await apiRequest<{ status?: unknown }>(baseUrl, '/health');
  if (typeof health?.status !== 'string') {
    throw new ApiError(200, 'not_thrustq', 'That address does not answer like a Thrustq instance.');
  }
}

/** Asks for the sign-in email. */
export async function requestCode(baseUrl: string, email: string): Promise<SignInRequestResult['status']> {
  await checkInstance(baseUrl);
  const result = await apiRequest<SignInRequestResult>(baseUrl, '/auth/sign-in', {
    method: 'POST',
    body: { email },
  });
  return result.status;
}

export type CodeResult =
  | { status: Exclude<SignInConfirmResult['status'], 'signed_in' | 'other_account'> }
  | { status: 'no_workspace' }
  | { status: 'signed_in'; me: CurrentUser };

/**
 * Uses the code of the email. A `signed_in` answer leaves a browser session in the cookie jar, which `finishSignIn`
 * turns into an API token and ends.
 */
export async function confirmCode(baseUrl: string, email: string, code: string): Promise<CodeResult> {
  const result = await apiRequest<SignInConfirmResult>(baseUrl, '/auth/sign-in/confirm', {
    method: 'POST',
    body: { email, code },
    cookies: true,
  });
  // `other_account` answers a sign-in link only, never a code.
  if (result.status === 'other_account') return { status: 'expired' };
  if (result.status !== 'signed_in') return { status: result.status };
  const me = await apiRequest<CurrentUser>(baseUrl, '/auth/me', { cookies: true });
  if (me.workspaces.length === 0) {
    await endBrowserSession(baseUrl);
    return { status: 'no_workspace' };
  }
  return { status: 'signed_in', me };
}

/** The sign-in by email needs the session only until the token exists. */
export async function endBrowserSession(baseUrl: string): Promise<void> {
  // Best effort: a session that stays behind expires by itself.
  await apiRequest(baseUrl, '/auth/sign-out', { method: 'POST', cookies: true }).catch(() => undefined);
}

/**
 * Makes the app's own token for `workspace` with the browser session of `confirmCode`, then ends that session, so the
 * only credential left on the device is the token.
 */
export async function finishSignIn(
  baseUrl: string,
  me: CurrentUser,
  workspace: CurrentUserWorkspace,
  tokenName: string,
): Promise<Session> {
  try {
    const { token, secret } = await apiRequest<CreateApiTokenResult>(baseUrl, '/tokens', {
      method: 'POST',
      cookies: true,
      query: { workspace_id: workspace.id },
      body: { name: tokenName, scope: 'read_write', expiresInDays: TOKEN_DAYS },
    });
    return {
      baseUrl,
      token: secret,
      ownsToken: true,
      scope: token.scope,
      workspace: { id: workspace.id, name: workspace.name },
      user: me.user,
    };
  } finally {
    await endBrowserSession(baseUrl);
  }
}

/** Signs in with a token the person made in the web app. */
export async function signInWithToken(baseUrl: string, secret: string): Promise<Session> {
  await checkInstance(baseUrl);
  const token = secret.trim();
  let me: CurrentUser;
  try {
    me = await apiRequest<CurrentUser>(baseUrl, '/auth/me', { token });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw new ApiError(401, 'unauthorized', 'That token does not work. It may be revoked or expired.');
    }
    throw error;
  }
  if (!me.workspace) throw new ApiError(403, 'no_workspace', 'This token reaches no workspace any more.');
  const self = await apiRequest<ApiToken>(baseUrl, '/tokens/self', { token });
  return {
    baseUrl,
    token,
    ownsToken: false,
    scope: self.scope,
    workspace: { id: me.workspace.id, name: me.workspace.name },
    user: me.user,
  };
}

/**
 * Revokes the token the app made. One the person pasted is only forgotten: something else may use it. Answers false
 * when a token the app made could not be revoked and still works.
 */
export async function revokeSessionToken(session: Session): Promise<boolean> {
  if (!session.ownsToken) return true;
  try {
    await apiRequest(session.baseUrl, '/tokens/self', { method: 'DELETE', token: session.token });
    return true;
  } catch (error) {
    // Revoked or expired already.
    return error instanceof ApiError && error.status === 401;
  }
}
