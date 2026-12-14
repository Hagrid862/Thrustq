import { Body, Controller, Delete, Get, Header, Param, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ApiToken,
  type ApiTokenList,
  type ApiTokenParams,
  apiTokenListSchema,
  apiTokenParamsSchema,
  apiTokenSchema,
  type CreateApiToken,
  type CreateApiTokenResult,
  createApiTokenResultSchema,
  createApiTokenSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { SessionOnly } from '../actor/token-scope.guard.js';
import { ApiTokenService } from './api-token.service.js';

/**
 * The signed-in person's personal access tokens. Browser session only: a token can't make, list or revoke tokens, so a
 * leaked one can't be used to mint a longer-lived one.
 */
@Controller('tokens')
@SessionOnly()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The request used an API token: tokens are managed in the web app' })
export class ApiTokenController {
  constructor(private readonly tokens: ApiTokenService) {}

  /** Makes a token. The secret is in the answer and shown once: only its hash is stored. */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: createApiTokenResultSchema })
  @ApiTooManyRequestsResponse({ description: 'Too many tokens made by this person. `Retry-After` says when.' })
  create(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: createApiTokenSchema }) body: CreateApiToken,
  ): Promise<CreateApiTokenResult> {
    return this.tokens.create(signedIn.userId, body);
  }

  /** The person's tokens that are not revoked, newest first. Never the secret. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: apiTokenListSchema })
  list(@SignedIn() signedIn: RequestUser): Promise<ApiTokenList> {
    return this.tokens.list(signedIn.userId);
  }

  /** Revokes a token: it can't be used any more. Revoking again is fine. */
  @Delete(':tokenId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: apiTokenSchema })
  @ApiNotFoundResponse({ description: 'No such token, or it is another person’s' })
  revoke(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: apiTokenParamsSchema }) params: ApiTokenParams,
  ): Promise<ApiToken> {
    return this.tokens.revoke(signedIn.userId, params.tokenId);
  }
}
