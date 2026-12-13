import type { NextFunction, Request, Response } from 'express';

/**
 * What the API tells the browser about its own responses (#222). They are JSON, never pages, so the policy is the
 * strictest one: a response that somehow gets rendered as a document can load nothing, run nothing and not be framed.
 * The web app serves the same paths (it forwards `/api/*`), so these headers reach the browser unchanged.
 */
const STATIC_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/** One year, subdomains included. Not `preload`: that is a promise that can't be taken back, for the owner to make. */
export const HSTS = 'max-age=31536000; includeSubDomains';

/**
 * Sets the security headers on every response, errors and 404s included, because it runs before routing.
 * `hsts` is asked on each request, so the configuration is read when the first one arrives, not when the app is
 * set up (the OpenAPI build sets the app up without a configuration). It says whether the app is served over https:
 * over http a browser ignores the header, but sending it would be a lie.
 */
export function securityHeaders({ hsts }: { hsts: () => boolean }) {
  return (_request: Request, response: Response, next: NextFunction) => {
    for (const [name, value] of Object.entries(STATIC_HEADERS)) response.setHeader(name, value);
    if (hsts()) response.setHeader('Strict-Transport-Security', HSTS);
    next();
  };
}
