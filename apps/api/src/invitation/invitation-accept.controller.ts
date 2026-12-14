import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AcceptInvitationResult,
  acceptInvitationResultSchema,
  type InvitationLookupResult,
  type InvitationTokenBody,
  invitationLookupResultSchema,
  invitationTokenBodySchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { Public, SignedIn } from '../actor/actor.guard.js';
import { ActorResolver, type RequestUser } from '../actor/actor-resolver.js';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { InvitationAcceptService } from './invitation-accept.service.js';

/** F3: the person with an invitation's token looks it up and accepts it. */
@Controller('invitations')
export class InvitationAcceptController {
  constructor(
    private readonly accepting: InvitationAcceptService,
    private readonly actors: ActorResolver,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * What the invitation of a token is: who invited, to which workspace, with which role, and which team or project
   * (F3 step 1). Public, since the person may not be signed in yet. The token is in the body, never in the URL. With
   * a session it also says `wrong_account` and `blocked`; an unknown token is 404 and a malformed one 400.
   */
  @Post('lookup')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: invitationLookupResultSchema })
  @ApiNotFoundResponse({ description: 'No invitation has this token' })
  @ApiTooManyRequestsResponse({ description: 'Too many lookups from this IP. `Retry-After` says when to try again.' })
  async lookup(
    @Body({ schema: invitationTokenBodySchema }) body: InvitationTokenBody,
    @Req() http: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InvitationLookupResult> {
    // The answer depends on the session cookie, so no cache may keep it.
    response.setHeader('Cache-Control', 'no-store');
    const person = await this.actors.resolve(http, response);
    return this.accepting.lookup(body.token, {
      ip: clientIp(http.socket.remoteAddress, http.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
      userId: person?.userId ?? null,
    });
  }

  /**
   * Accepts the invitation: the signed-in person joins the workspace and the team and project of its scope (F3). The
   * answer is 200 whatever happened and says which: `accepted`, `wrong_account`, `blocked`, `expired`, `revoked` or
   * `used`. A link works for one person only. An unknown token is 404.
   */
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: acceptInvitationResultSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiNotFoundResponse({ description: 'No invitation has this token' })
  accept(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: invitationTokenBodySchema }) body: InvitationTokenBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AcceptInvitationResult> {
    response.setHeader('Cache-Control', 'no-store');
    return this.accepting.accept(signedIn.userId, body.token);
  }
}
