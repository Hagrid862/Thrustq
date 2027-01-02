/**
 * The security headers of the web app (#222). The API sets its own (`apps/api/src/common/security-headers.ts`); the
 * web app forwards `/api/*` unchanged, so those reach the browser as they are.
 *
 * Two parts: `contentSecurityPolicy` needs a fresh nonce per request, so `proxy.ts` sets it on every page; the rest
 * never changes and is set on every path by `next.config.ts`.
 */

/** A fresh, unguessable value for one response: the nonce of the CSP. 128 bits, base64. */
export function makeNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

/**
 * The Content Security Policy of a page.
 *
 * - **Scripts** run only with this response's nonce (`'strict-dynamic'` lets those scripts load their chunks), so an
 *   injected `<script>` or `onclick=` does nothing. In development React needs `'unsafe-eval'` for its debugging
 *   information; production does not.
 * - **Styles** (`<style>` and `<link>`) are the app's own files or carry the nonce. Development allows inline ones
 *   (see below); production does not.
 * - **Style attributes** are the one exception: a `style="…"` the server renders cannot carry a nonce. The sidebar's
 *   remembered width (a cookie, `sidebar-dock.tsx`) is one; without the exception the first paint ignores it. A style
 *   attribute cannot run script, so it is allowed without opening `<style>` elements.
 * - Fonts, images (and `data:` ones, for the CSS icons, and `blob:` ones, for the preview of a picture that was just
 *   picked, which only this page's own scripts can make), workers, `fetch`, sync and the dev server's socket stay on this
 *   origin.
 *   Nothing is framed, no plugin loads, the page cannot change its base URL, and forms post only to this origin and to
 *   GitHub, where registering a workspace's GitHub App takes a form post (docs/guides/github-app.md).
 */
export function contentSecurityPolicy(
  nonce: string,
  { development, githubUrl = 'https://github.com' }: { development: boolean; githubUrl?: string },
): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // The dev server injects `<style>` elements for hot reloading, with no nonce. A nonce next to 'unsafe-inline' would
    // switch it off, so development has the one or the other.
    development ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    // The app's own web workers (the Markdown parser's, the shell's). Said outright: `'strict-dynamic'` in
    // `script-src`, which would stand in, ignores `'self'`.
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' ${new URL(githubUrl).origin}`,
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

/** One year, subdomains included. Not `preload`: that promise can't be taken back, so it is the owner's to make. */
export const HSTS = 'max-age=31536000; includeSubDomains';

/** The headers that don't depend on the request, for every path. `hsts` only in production, which is https. */
export function staticSecurityHeaders({ hsts }: { hsts: boolean }): { key: string; value: string }[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
    ...(hsts ? [{ key: 'Strict-Transport-Security', value: HSTS }] : []),
  ];
}
