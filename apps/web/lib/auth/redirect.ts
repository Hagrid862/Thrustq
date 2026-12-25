import { clearIdentityHints } from '../sync/identity-hint';
import { isSignInPath, signInPath } from './return-to';

let redirecting = false;
let held = 0;

/**
 * Keeps a 401 from navigating until the returned function is called. For a page that is ending its own session
 * ("Sign out everywhere", #700) and has the local copy to delete first: another request's 401 would leave the page
 * before that happened.
 */
export function holdSignInRedirect(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
  };
}

/**
 * A page restored by the Back button keeps its memory, and must be able to redirect again. `pageshow` also
 * fires after an ordinary load, which can come after the first 401: that one must not allow a second redirect.
 */
function reset(event: PageTransitionEvent) {
  if (event.persisted) redirecting = false;
}

/**
 * Sends the person to sign-in, keeping the page they are on to return to. Many requests can fail with 401 at
 * once, so only the first call navigates, and none does on the sign-in pages: there is no loop.
 *
 * A full page load, not a router push: it works outside React, and drops what the old session had in memory.
 * `replace`, so Back doesn't lead to a page that redirects again. The local copy and the sync queue are not
 * touched (sync protocol: a 401 keeps them), but the identity hints go: no copy opens again without a session.
 */
export function redirectToSignIn(): void {
  if (typeof window === 'undefined' || held > 0) return;
  clearIdentityHints();
  if (redirecting) return;
  const { pathname, search, hash } = window.location;
  if (isSignInPath(pathname)) return;
  redirecting = true;
  window.addEventListener('pageshow', reset);
  window.location.replace(signInPath(`${pathname}${search}${hash}`));
}
