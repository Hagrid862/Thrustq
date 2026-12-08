import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse } from '@nestjs/swagger';
import {
  type SignInRequest,
  type SignInRequestResult,
  signInRequestResultSchema,
  signInRequestSchema,
} from '@thrustq/shared';
import { SignInService } from './sign-in.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly signIn: SignInService) {}

  /**
   * Sends the sign-in email with the link and the code, or answers that the address is invite-only (F1). Both are
   * 200 with the same shape; a new email invalidates the previous one.
   */
  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: signInRequestResultSchema })
  @ApiServiceUnavailableResponse({ description: 'The email was not accepted for delivery. Ask again.' })
  request(@Body({ schema: signInRequestSchema }) input: SignInRequest): Promise<SignInRequestResult> {
    return this.signIn.request(input);
  }
}
