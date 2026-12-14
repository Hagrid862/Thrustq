import { Injectable } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import type { Request, Response } from 'express';
import { SessionService } from '../auth/session.service.js';
import { SessionCookie } from '../auth/session-cookie.js';
import { bearerOf, TokenActorResolver } from './token-actor-resolver.js';

/** The signed-in person a request acts for. The workspace comes from the request itself (sync-protocol.md). */
export interface RequestUser {
  readonly userId: string;
  /** Set when the request came with an API token instead of the session cookie. It never has more than the person. */
  readonly token?: { readonly id: string; readonly scope: ApiTokenScope };
}

/**
 * Who sent the request: the seam between the routes and authentication. `ActorGuard` asks it, and answers `401` when
 * it returns null. `response` is there so a resolver can refresh its credential (the session cookie).
 */
export abstract class ActorResolver {
  abstract resolve(request: Request, response: Response): Promise<RequestUser | null>;
}

/**
 * The person of the session cookie (ADR 0003, Sessions). Null for no cookie, an unknown, revoked or expired session
 * alike, so a `401` never says which. When the use extended the session, the cookie is sent again with the new
 * lifetime, and the response is `Cache-Control: no-store` so no cache keeps the `Set-Cookie`.
 */
@Injectable()
export class SessionActorResolver extends ActorResolver {
  constructor(
    private readonly sessions: SessionService,
    private readonly cookie: SessionCookie,
  ) {
    super();
  }

  async resolve(request: Request, response: Response): Promise<RequestUser | null> {
    const token = this.cookie.read(request);
    const session = await this.sessions.authenticate(token);
    if (!session || !token) return null;
    if (session.extended) {
      this.cookie.set(response, token, session.expiresAt);
      response.setHeader('Cache-Control', 'no-store');
    }
    return { userId: session.userId };
  }
}

/**
 * The person of the request, by the credential it carries: `Authorization: Bearer <token>` is an API token (and only
 * that: a request with a bearer header that fails is `401`, even if it also carries a valid cookie), anything else is
 * the session cookie. Other `Authorization` schemes are ignored.
 */
@Injectable()
export class HttpActorResolver extends ActorResolver {
  constructor(
    private readonly sessions: SessionActorResolver,
    private readonly tokens: TokenActorResolver,
  ) {
    super();
  }

  resolve(request: Request, response: Response): Promise<RequestUser | null> {
    return bearerOf(request) === undefined ? this.sessions.resolve(request, response) : this.tokens.resolve(request);
  }
}

/**
 * The header the test-only resolver (`src/test/actor.ts`) reads in the API's own tests. Nothing outside `src/test`
 * reads it: the app itself knows only the session cookie.
 */
export const TEST_USER_HEADER = 'x-test-user-id';
