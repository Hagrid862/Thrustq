import { Controller, Delete, Get, Header, NotFoundException, Param, Req, Res } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type RevokeSessionResult,
  revokeSessionResultSchema,
  type SignOutEverywhereResult,
  signOutEverywhereResultSchema,
  type UserSessionList,
  type UserSessionParams,
  userSessionListSchema,
  userSessionParamsSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { SessionService } from './session.service.js';
import { SessionCookie } from './session-cookie.js';

/**
 * The signed-in person's own sessions (#700). Browser session only: a token can't see or end them (no route opts in
 * with `@AllowApiToken`). Every query is by the person's id, so another person's session is not found. Ending a
 * session does not revoke API tokens; they have their own page.
 */
@Controller('auth/sessions')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({
  description: 'The request used an API token, or did not come from the web app (the `Origin` check)',
})
export class SessionController {
  constructor(
    private readonly sessions: SessionService,
    private readonly cookie: SessionCookie,
  ) {}

  /** Where the person is signed in: their open sessions, this one first. Never a token or its hash. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: userSessionListSchema })
  async list(@SignedIn() signedIn: RequestUser, @Req() http: Request): Promise<UserSessionList> {
    const rows = await this.sessions.list(signedIn.userId, this.cookie.read(http));
    return {
      sessions: rows.map((row) => ({
        id: row.id,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        current: row.current,
      })),
    };
  }

  /**
   * Ends one session: its cookie never works again. Ending it twice is fine. Ending the request's own session signs the
   * person out here and clears the cookie.
   */
  @Delete(':sessionId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: revokeSessionResultSchema })
  @ApiNotFoundResponse({ description: 'No such session, or it is another person’s' })
  async revoke(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: userSessionParamsSchema }) params: UserSessionParams,
    @Req() http: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RevokeSessionResult> {
    const revoked = await this.sessions.revokeOwn(signedIn.userId, params.sessionId, this.cookie.read(http));
    if (!revoked) throw new NotFoundException('Session not found');
    if (revoked.current) this.cookie.clear(response);
    return { status: 'revoked', signedOut: revoked.current };
  }

  /** "Sign out everywhere": ends every session of the person, this one too, and clears the cookie. */
  @Delete()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: signOutEverywhereResultSchema,
    description: 'The `Set-Cookie` header clears the session cookie.',
  })
  async revokeAll(
    @SignedIn() signedIn: RequestUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SignOutEverywhereResult> {
    await this.sessions.revokeAll(signedIn.userId);
    this.cookie.clear(response);
    return { status: 'signed_out' };
  }
}
