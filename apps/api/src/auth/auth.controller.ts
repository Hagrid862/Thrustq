import { Body, Controller, Header, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import {
  type SignInConfirm,
  type SignInConfirmResult,
  type SignInRequest,
  type SignInRequestResult,
  signInConfirmResultSchema,
  signInConfirmSchema,
  signInRequestResultSchema,
  signInRequestSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { SessionCookie } from './session-cookie.js';
import { SignInService } from './sign-in.service.js';
import { SignInConfirmService } from './sign-in-confirm.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly signIn: SignInService,
    private readonly signInConfirm: SignInConfirmService,
    private readonly sessionCookie: SessionCookie,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Sends the sign-in email with the link and the code, or answers that the address is invite-only (F1). Both are
   * 200 with the same shape; a new email invalidates the previous one. Too many requests for the address or from the
   * client's IP are refused with 429 before anything else, and then the previous email keeps working.
   */
  @Post('sign-in')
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
   * Uses a sign-in email, by the link's token (the "Sign in" button of the page the link opens) or by the code with
   * its address, and sets the session cookie (F1, ADR 0003). Only this POST signs in: opening the link does not.
   * Every answer is 200 and says what happened; too many confirmations from the client's IP are refused with 429.
   */
  @Post('sign-in/confirm')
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

  private clientIp(http: Request): string | undefined {
    return clientIp(http.socket.remoteAddress, http.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS);
  }
}
