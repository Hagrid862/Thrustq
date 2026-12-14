import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { CONFIG, type Config } from '../config/config.js';

/** Methods that change nothing, so a cross-site request can't make them do harm. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The origin of a `Referer`, or null when it has none (an unparsable value, or `about:client`). */
function refererOrigin(referer: string): string | null {
  const url = URL.parse(referer);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.origin : null;
}

/**
 * The `Origin` check of ADR 0003 (Sessions): a request that may change data (anything but GET, HEAD and OPTIONS)
 * must come from the web app's own origin, `PUBLIC_APP_URL`, compared exactly: scheme, host and port. Anything else
 * is `403 forbidden`, on every route, public ones included (so a foreign page can't sign someone in or out either).
 *
 * - `Origin` present: it must equal `PUBLIC_APP_URL`. `null` (a sandboxed frame, a cross-origin redirect) is refused,
 *   as is a look-alike such as `https://thrustq.example.com.evil.test`.
 * - `Origin` missing: every current browser sends it on such a request, so this is not a cross-site browser request
 *   unless the browser is very old. A `Referer` or a `Sec-Fetch-Site` header, if there is one, must still say this
 *   origin (`same-origin`). With neither, the request passes: a client outside a browser (curl, a later native app
 *   with its own token) has no site to forge from, and the session cookie is `SameSite=Lax`, so a cross-site
 *   browser request doesn't carry it anyway.
 *
 * Global (`APP_GUARD` in `AppModule`), registered before `ActorGuard`, so a foreign request is refused before its
 * session is looked up.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly origin: string;

  constructor(@Inject(CONFIG) config: Pick<Config, 'PUBLIC_APP_URL'>) {
    // `loadConfig` already reduced it to an origin; this keeps the comparison exact if it's given another way.
    this.origin = new URL(config.PUBLIC_APP_URL).origin;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) return true;
    if (this.isSameOrigin(request)) return true;
    throw new ForbiddenException('This request must come from the Thrustq web app');
  }

  private isSameOrigin(request: Request): boolean {
    const { origin, referer } = request.headers;
    if (origin !== undefined) return origin === this.origin;
    if (referer !== undefined && refererOrigin(referer) !== this.origin) return false;
    const site = request.headers['sec-fetch-site'];
    return site === undefined || site === 'same-origin';
  }
}
