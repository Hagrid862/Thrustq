import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CONFIG, type Config } from '../config/config.js';

/**
 * The session cookie of the web app (ADR 0003, Sessions): `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no
 * `Domain`, and as long-lived as the session.
 *
 * Over https (production requires it) the name has the `__Host-` prefix, so the browser accepts the cookie only from
 * this exact origin over https, and no subdomain can set or replace it. A local `http://localhost` app can't keep a
 * `Secure` cookie in every browser, so there the cookie is neither `Secure` nor prefixed.
 */
@Injectable()
export class SessionCookie {
  readonly name: string;
  readonly secure: boolean;

  constructor(@Inject(CONFIG) config: Pick<Config, 'PUBLIC_APP_URL'>) {
    this.secure = new URL(config.PUBLIC_APP_URL).protocol === 'https:';
    this.name = this.secure ? '__Host-thrustq_session' : 'thrustq_session';
  }

  /** Sets the cookie to `token` until `expiresAt`. */
  set(response: Response, token: string, expiresAt: Date): void {
    response.cookie(this.name, token, {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt,
    });
  }

  /** Removes the cookie (sign-out, #82). */
  clear(response: Response): void {
    response.clearCookie(this.name, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: '/' });
  }

  /** The token the request carries, if any. Read from the `Cookie` header: the API has no cookie parser. */
  read(request: Request): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;
    for (const pair of header.split(';')) {
      const separator = pair.indexOf('=');
      if (separator > 0 && pair.slice(0, separator).trim() === this.name) return pair.slice(separator + 1).trim();
    }
    return undefined;
  }
}
