import { applyDecorators, Header } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AllowApiToken } from '../actor/actor.guard.js';
import { idempotencyHeader } from '../issue-api/issue-api.controller.js';

/** What every controller of the resource API answers alike. */
export const ResourceController = () =>
  applyDecorators(
    ApiUnauthorizedResponse({ description: 'Not signed in, or the token is unknown, revoked or expired' }),
    ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' }),
  );

/** A route any token may read. */
export const TokenRead = () => applyDecorators(AllowApiToken('read'), Header('Cache-Control', 'no-store'));

/** A route a `read_write` token may write: retried with an `Idempotency-Key`, and limited per token. */
export const TokenWrite = () =>
  applyDecorators(
    AllowApiToken('read_write'),
    Header('Cache-Control', 'no-store'),
    idempotencyHeader,
    ApiBadRequestResponse({ description: 'The body is not valid' }),
    ApiForbiddenResponse({ description: 'The API token can only read, or the caller’s role does not allow this' }),
    ApiConflictResponse({ description: 'A rule of the data refused the change' }),
    ApiTooManyRequestsResponse({
      description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
    }),
    ApiServiceUnavailableResponse({ description: 'The server is busy. `Retry-After` says when.' }),
  );
