import { Body, Controller, Delete, Get, Header, NotFoundException, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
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
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { ApiTokenService } from './api-token.service.js';

/**
 * The signed-in person's personal access tokens. Browser session only, apart from `self`: a token can't make, list or
 * revoke tokens, so a leaked one can't mint a longer-lived one (the route doesn't opt in with `@AllowApiToken`, so it
 * is `403` for every token).
 */
@Controller('tokens')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The request used an API token: tokens are managed in the web app' })
export class ApiTokenController {
  constructor(private readonly tokens: ApiTokenService) {}

  /**
   * The calling token's own metadata: its name, scope, expiry and last use, so a client learns what it may do without
   * parsing error messages. For a token only; a browser session has no "self" token, so a cookie gets `404`. Never the
   * secret or the hash.
   */
  @Get('self')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: apiTokenSchema })
  @ApiNotFoundResponse({ description: 'The request used the session cookie, not an API token' })
  self(@SignedIn() signedIn: RequestUser): Promise<ApiToken> {
    if (signedIn.credential?.kind !== 'api_token') throw new NotFoundException('Token not found');
    return this.tokens.find(signedIn.userId, signedIn.credential.id);
  }

  /** Makes a token. The secret is in the answer and shown once: only its hash is stored. */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: createApiTokenResultSchema })
  @ApiConflictResponse({ description: 'The person already has 20 active tokens' })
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
