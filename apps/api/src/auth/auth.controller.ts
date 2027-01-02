import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CurrentUser,
  currentUserSchema,
  type SignInConfirm,
  type SignInConfirmResult,
  type SignInLink,
  type SignInLinkResult,
  type SignInRequest,
  type SignInRequestResult,
  type SignOutResult,
  signInConfirmResultSchema,
  signInConfirmSchema,
  signInLinkResultSchema,
  signInLinkSchema,
  signInRequestResultSchema,
  signInRequestSchema,
  signOutResultSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { AllowApiToken, Public, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { CurrentUserService } from './current-user.service.js';
import { SessionService } from './session.service.js';
import { SessionCookie } from './session-cookie.js';
import { SignInService } from './sign-in.service.js';
import { SignInConfirmService } from './sign-in-confirm.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly signIn: SignInService,
    private readonly signInConfirm: SignInConfirmService,
    private readonly sessionCookie: SessionCookie,
    private readonly sessions: SessionService,
    private readonly currentUser: CurrentUserService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Sends the sign-in email with the link and the code, or answers that the address is invite-only (F1). Both are
   * 200 with the same shape; a new email invalidates the previous one. Too many requests for the address or from the
   * client's IP are refused with 429 before anything else, and then the previous email keeps working.
   */
  @Post('sign-in')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: signInRequestResultSchema })
  @ApiTooManyRequestsResponse({
    description: 'Too many sign-in requests for the address or from this IP. `Retry-After` says when to ask again.',
  })
  @ApiServiceUnavailableResponse({ description: 'The email was not accepted for delivery. Ask again.' })
  request(
    @Body({ schema: signInRequestSchema }) input: SignInRequest,
    @Req() http: Request,
  ): Promise<SignInRequestResult> {
    return this.signIn.request(input, this.clientIp(http));
  }

  /**
   * Whose a sign-in link is, for the page the link opens: its address, and the address of another account this browser
   * is signed in to. Nothing is used up and nobody is signed in. Only the holder of the link's token learns anything,
   * and that token signs in by itself. Too many from the client's IP are refused with 429.
   */
  @Post('sign-in/link')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: signInLinkResultSchema })
  @ApiTooManyRequestsResponse({ description: 'Too many requests from this IP. `Retry-After` says when to try again.' })
  link(@Body({ schema: signInLinkSchema }) input: SignInLink, @Req() http: Request): Promise<SignInLinkResult> {
    return this.signInConfirm.describeLink(input, {
      ip: this.clientIp(http),
      previousToken: this.sessionCookie.read(http),
    });
  }

  /**
   * Uses a sign-in email, by the link's token (the "Sign in" button of the page the link opens) or by the code with
   * its address, and sets the session cookie (F1, ADR 0003). Only this POST signs in: opening the link does not.
   * Every answer is 200 and says what happened; too many confirmations from the client's IP are refused with 429.
   */
  @Post('sign-in/confirm')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: signInConfirmResultSchema,
    description: 'On `signed_in`, the `Set-Cookie` header carries the session cookie (HttpOnly, SameSite=Lax).',
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many confirmations from this IP. `Retry-After` says when to try again.',
  })
  async confirm(
    @Body({ schema: signInConfirmSchema }) input: SignInConfirm,
    @Req() http: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SignInConfirmResult> {
    const { result, session } = await this.signInConfirm.confirm(input, {
      ip: this.clientIp(http),
      userAgent: http.headers['user-agent'],
      previousToken: this.sessionCookie.read(http),
    });
    if (session) this.sessionCookie.set(response, session.token, session.expiresAt);
    return result;
  }

  /**
   * Who is signed in: the person and their current workspace with their role, or a null workspace before they have
   * one. `401` without a valid session, whatever the reason (none, unknown, expired or revoked).
   */
  @Get('me')
  // One of the routes an API token reaches: with `GET /api/tokens/self` the two of #404, before the issue endpoints (#405).
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: currentUserSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  async me(@SignedIn() signedIn: RequestUser): Promise<CurrentUser> {
    const current = await this.currentUser.find(signedIn.userId, signedIn.credential?.workspaceId);
    // A session belongs to an existing user (the foreign key cascades), so this is only a race with a deletion.
    if (!current) throw new UnauthorizedException('Sign in to continue');
    return current;
  }

  /**
   * Signs out (F21): revokes the session the cookie names, so that cookie never works again, and clears the cookie.
   * Public and idempotent: without a valid session it still clears the cookie and answers `signed_out`.
   */
  @Post('sign-out')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: signOutResultSchema,
    description: 'The `Set-Cookie` header clears the session cookie.',
  })
  @ApiForbiddenResponse({ description: 'The request did not come from the web app (the `Origin` check)' })
  async signOut(@Req() http: Request, @Res({ passthrough: true }) response: Response): Promise<SignOutResult> {
    await this.sessions.signOut(this.sessionCookie.read(http));
    this.sessionCookie.clear(response);
    return { status: 'signed_out' };
  }

  private clientIp(http: Request): string | undefined {
    return clientIp(http.socket.remoteAddress, http.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS);
  }
}
