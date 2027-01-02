import { api } from '../api/client';
import { isSignOutPending } from './sign-out-state';

/**
 * `checkSession` for the sign-in screen, without its code in the first load: the session gate brings the local database
 * and the sync engine, which a signed-out visitor has no use for. It asks who is signed in first, and only with a
 * session, or with a sign-out still to finish, loads the rest and runs `checkSession`, which asks again and does
 * everything it does elsewhere. Rejects without a session, as `checkSession` does.
 */
export async function checkSignedIn(): Promise<unknown> {
  if (!isSignOutPending()) await api('get', '/api/auth/me');
  const { checkSession } = await import('./session-gate');
  return checkSession();
}
