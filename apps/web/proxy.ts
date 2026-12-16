import { type NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy, makeNonce } from './lib/security-headers';

/**
 * Gives every page its own Content Security Policy with a fresh nonce (#222). Next.js reads the nonce from the request's
 * policy and puts it on its own scripts and styles while rendering, which is why the pages are rendered per request.
 */
export function proxy(request: NextRequest) {
  const nonce = makeNonce();
  const policy = contentSecurityPolicy(nonce, { development: process.env.NODE_ENV === 'development' });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  // Pages only: not the API (it sets its own policy), the built files, the service worker script, or prefetches (they are not rendered). The
  // segments end with a slash: a workspace called "api-labs" or "apiary" is a page and needs its policy.
  matcher: [
    {
      source: '/((?!api/|_next/static/|_next/image|favicon.ico|sw.js$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
