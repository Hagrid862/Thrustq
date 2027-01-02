import { type PullResponse, SYNC_PROTOCOL_VERSION, SYNC_USER_HEADER } from '@thrustq/shared';
import { type NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy, makeNonce } from './lib/security-headers';
import { parseThemeChoice, THEME_COOKIE, THEME_MAX_AGE_SECONDS } from './lib/theme';

/**
 * Gives every page its own Content Security Policy with a fresh nonce (#222). Next.js reads the nonce from the request's
 * policy and puts it on its own scripts and styles while rendering, which is why the pages are rendered per request.
 */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/sync/')) return refuseEarlierTab(request);

  const nonce = makeNonce();
  const policy = contentSecurityPolicy(nonce, {
    development: process.env.NODE_ENV === 'development',
    // The same setting the API reads: a server that talks to another GitHub posts its manifest there.
    githubUrl: process.env.GITHUB_WEB_URL || undefined,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  renewTheme(request, response);
  return response;
}

/**
 * A tab opened before a deploy runs the old code on the local database that a tab of this build has upgraded. It would
 * write rows without what it doesn't know, move the shared cursor past them, and drop queued changes it can't read.
 * Such a build names no person on its sync requests, as every build since does (`SYNC_USER_HEADER`): it is answered
 * `upgrade_required`, which makes it write nothing and reload once, its queue kept (sync-protocol.md).
 *
 * The web app answers, not the API, so the refusal is on exactly while this build is the deployed one: not before `web`
 * is deployed, when a reload would bring the old build again, and not after `web` is rolled back.
 */
function refuseEarlierTab(request: NextRequest) {
  if (request.headers.has(SYNC_USER_HEADER)) return NextResponse.next();
  const answer: Extract<PullResponse, { type: 'upgrade_required' }> = {
    type: 'upgrade_required',
    min_protocol_version: SYNC_PROTOCOL_VERSION + 1,
  };
  return NextResponse.json(answer);
}

/**
 * Safari keeps a cookie that a script set for 7 days only, so the chosen theme (`lib/theme.ts`) would be gone after a
 * week: a page load sends it again from the server. Only a load asks for HTML. A client navigation does not renew it, as
 * a choice made while one is on its way would be undone.
 */
function renewTheme(request: NextRequest, response: NextResponse) {
  if (!request.headers.get('accept')?.includes('text/html')) return;
  const theme = parseThemeChoice(request.cookies.get(THEME_COOKIE)?.value);
  if (theme === 'system') return;
  response.cookies.set(THEME_COOKIE, theme, {
    path: '/',
    maxAge: THEME_MAX_AGE_SECONDS,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
  });
}

export const config = {
  // Pages, and the sync endpoints (`refuseEarlierTab`). Not the rest of the API (it sets its own policy), the built
  // files, the service worker script, or prefetches (they are not rendered). The segments end with a slash: a workspace
  // called "api-labs" or "apiary" is a page and needs its policy.
  matcher: [
    {
      source: '/((?!api/|_next/static/|_next/image|favicon.ico|sw.js$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
    '/api/sync/:path*',
  ],
};
