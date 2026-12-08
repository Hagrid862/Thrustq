import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import {
  type SignInRequest,
  type SignInRequestResult,
  signInRequestResultSchema,
  signInRequestSchema,
} from '@thrustq/shared';
import type { Request } from 'express';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { SignInService } from './sign-in.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly signIn: SignInService,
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
    const ip = clientIp(http.socket.remoteAddress, http.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS);
    return this.signIn.request(input, ip);
  }
}
