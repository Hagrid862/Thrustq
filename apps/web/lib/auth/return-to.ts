/**
 * Every page under this path is public: a 401 there redirects nowhere. #173 and #174 build their screens here,
 * the magic-link page included.
 */
export const signInRoute = '/sign-in';

/**
 * Where to go after sign-in when no page was asked for. My issues (`routes.myIssues`) needs the workspace slug,
 * which only the session knows, so this stays the start page, which leads on to My issues once it can (#82, #86).
 */
export const defaultReturnTo = '/';

/** The query parameter of the sign-in route that holds the page the person wanted. */
export const returnToParam = 'returnTo';

/** Any host works: it only has to differ from every host a value could name. */
const base = 'http://same-origin.invalid';

export function isSignInPath(pathname: string): boolean {
  return pathname === signInRoute || pathname.startsWith(`${signInRoute}/`);
}

/**
 * The page to go to after sign-in. The value comes from the address bar, so anyone can put anything in it:
 * only a path on this origin is accepted (no open redirect), and everything else is `defaultReturnTo`.
 */
export function safeReturnTo(value: string | null | undefined): string {
  // Browsers read `\` as `/` and drop tabs and newlines, so `/\host` and `/<tab>/host` would leave the origin.
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\p{Cc}]/u.test(value)) return defaultReturnTo;
  const url = new URL(value, base);
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Normalizing can still produce `//host`, as from `/.//host`.
  if (path.startsWith('//')) return defaultReturnTo;
  // Back to sign-in would be a loop, and `/api/*` is not a page.
  if (isSignInPath(url.pathname) || url.pathname === '/api' || url.pathname.startsWith('/api/')) return defaultReturnTo;
  return path;
}

/** The sign-in route that leads back to `returnTo`. */
export function signInPath(returnTo?: string): string {
  const target = safeReturnTo(returnTo);
  return target === defaultReturnTo
    ? signInRoute
    : `${signInRoute}?${new URLSearchParams({ [returnToParam]: target })}`;
}
