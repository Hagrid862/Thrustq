import { Injectable, NotFoundException } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import type { Request, Response } from 'express';
import { SessionService } from '../auth/session.service.js';
import { SessionCookie } from '../auth/session-cookie.js';

/** The signed-in person a request acts for. The workspace comes from the request itself (sync-protocol.md). */
export interface RequestUser {
  readonly userId: string;
  /** The session of the cookie. Absent for an API token. */
  readonly sessionId?: string;
  /**
   * Set when the request came with an API token instead of the session cookie. It acts as the person and never has
   * more than they do; `scope` only narrows what the route that opted in lets it do.
   */
  readonly credential?: {
    readonly kind: 'api_token';
    readonly id: string;
    readonly scope: ApiTokenScope;
    /** The one workspace the token reaches (#716). Null: its owner is in none it may reach. */
    readonly workspaceId: string | null;
  };
}

/** No workspace has it: what a token that reaches none is scoped to, so every lookup finds nothing. */
const NO_WORKSPACE = '00000000-0000-0000-0000-000000000000';

/**
 * The workspace a request is held to when it names one in a query or a body, or may name none (a `{workspaceId}` path
 * segment is `ActorGuard`'s to check). A browser session keeps what it named. An API token reaches one workspace
 * (#716): naming another is 404, as for one that doesn't exist, and naming none means that one.
 */
export function scopedWorkspace(user: RequestUser, requested?: string): string | undefined {
  if (!user.credential) return requested;
  const own = user.credential.workspaceId ?? NO_WORKSPACE;
  if (requested !== undefined && requested.toLowerCase() !== own) throw new NotFoundException();
  return own;
}

/**
 * Who sent the request: the seam between the routes and authentication. `ActorGuard` asks it, and answers `401` when
 * it returns null. `response` is there so a resolver can refresh its credential (the session cookie).
 */
export abstract class ActorResolver {
  abstract resolve(request: Request, response: Response): Promise<RequestUser | null>;

  /**
   * The person the request's credential still names, or null: asked again when the answer waited (a sign-out in between
   * must not get it). Touches nothing of the response, which may have started.
   */
  abstract stillSignedIn(request: Request): Promise<string | null>;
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
    return { userId: session.userId, sessionId: session.sessionId };
  }

  async stillSignedIn(request: Request): Promise<string | null> {
    const session = await this.sessions.authenticate(this.cookie.read(request));
    return session?.userId ?? null;
  }
}

/**
 * The header the test-only resolver (`src/test/actor.ts`) reads in the API's own tests. Nothing outside `src/test`
 * reads it: the app itself knows only the session cookie.
 */
export const TEST_USER_HEADER = 'x-test-user-id';
