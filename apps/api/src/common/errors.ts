import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import type { ApiError, ApiErrorCode, ApiErrorIssue } from '@thrustq/shared';
import type { Request, Response } from 'express';
import { captureError } from '../monitoring/monitoring.js';
import { errorForLog } from './error-for-log.js';

export { errorForLog };

/**
 * 429 `rate_limited`: too many requests, try again in `retryAfterSeconds`. The error filter sends that as the
 * `Retry-After` header. The message names no limit and no subject, so it says nothing about the caller's input.
 */
export class RateLimitedException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super('Too many requests. Wait a moment and try again.', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/**
 * 503 `service_unavailable` on purpose: the server is doing as much of this as it takes at once, try again in
 * `retryAfterSeconds` (the `Retry-After` header). Load, not a fault, so it is not reported as one.
 */
export class ServerBusyException extends ServiceUnavailableException {
  constructor(readonly retryAfterSeconds: number) {
    super('Try again in a moment');
  }
}

/**
 * 409: the description changed since the version the client wrote against (`issue.set_description`, ADR 0002). The body
 * carries the current version, so a client reads the issue again and merges instead of parsing the message.
 */
export class DescriptionConflictException extends ConflictException {
  constructor(readonly currentVersion: number) {
    super('The description changed since it was loaded');
  }
}

/**
 * 422 `idempotency_key_reused`: the `Idempotency-Key` names an earlier request with another target or body, so nothing
 * was done. `resourceId` is what that request made, when a create with the same target was applied (#581).
 */
export class IdempotencyKeyReusedException extends HttpException {
  constructor(readonly resourceId?: string) {
    super(
      'This Idempotency-Key was already used for a different request. Nothing was changed: use a new key.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

/**
 * 409 on a create: a row of the caller's own holds the spare id the key gives it, so an earlier request with this key
 * made it and its stored answer is gone (#637). `resourceId` is that row: only the server can work out a spare id.
 */
export class CreatedEarlierException extends ConflictException {
  constructor(
    message: string,
    readonly resourceId: string,
  ) {
    super(message);
  }
}

/** The header of an answer whose write was not run now: it is the stored result of an earlier request. */
export const REPLAYED_HEADER = 'Idempotent-Replayed';

/** What a refused or failed write says besides its error: whether it was a stored refusal, and how far a `PATCH` got. */
export interface RefusedWrite {
  readonly replayed?: boolean;
  readonly applied_fields?: string[];
  readonly failed_field?: string;
}

const refusedWrites = new WeakMap<object, RefusedWrite>();

/** Adds to what is known about the refusal `error`, for the filter to answer with. */
export function noteRefusedWrite<T extends object>(error: T, note: RefusedWrite): T {
  refusedWrites.set(error, { ...refusedWrites.get(error), ...note });
  return error;
}

type Issue = Parameters<NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>>[0][number];

/** Thrown by the validation pipe when a body, query or path parameter doesn't match its schema. */
export class ValidationException extends BadRequestException {
  constructor(readonly issues: ApiErrorIssue[]) {
    super('The request is not valid');
  }
}

function toIssue(issue: Issue): ApiErrorIssue {
  const path = (issue.path ?? []).map((segment) => {
    const key = typeof segment === 'object' ? segment.key : segment;
    return typeof key === 'number' ? key : String(key);
  });
  return { path, message: issue.message };
}

/** The API error body's `issues` for a list of schema issues (zod's included). */
export const toApiIssues = (issues: readonly Issue[]): ApiErrorIssue[] => issues.map(toIssue);

/** Validates every `@Body`, `@Query` and `@Param` that has a `schema` and reports problems as `ValidationException`. */
export const validationPipe = new StandardSchemaValidationPipe({
  exceptionFactory: (issues) => new ValidationException(issues.map(toIssue)),
});

const codeByStatus: Partial<Record<number, ApiErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'bad_request',
  [HttpStatus.UNAUTHORIZED]: 'unauthorized',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.CONFLICT]: 'conflict',
  [HttpStatus.TOO_MANY_REQUESTS]: 'rate_limited',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'service_unavailable',
};

/**
 * Turns any error into the one error body of the API (`apiErrorSchema` in packages/shared).
 *
 * Not found always has the same body, whatever was thrown, so a response never tells a missing thing from one the
 * caller may not see. For something the caller can't see, throw `NotFoundException`, never `ForbiddenException`.
 * Unexpected errors are logged and answered with a generic message.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = response.locals.requestId ?? 'unknown';
    const { status, body } = this.describe(exception);
    if (status >= 500 && !(exception instanceof ServerBusyException)) {
      // A deliberate HttpException says what happened; anything else needs its stack.
      const error = exception instanceof HttpException ? exception.message : errorForLog(exception);
      this.logger.error({ requestId, error });
      const request = host.switchToHttp().getRequest<Request | undefined>();
      captureError(exception, {
        source: 'http',
        request_id: requestId,
        status,
        method: request?.method,
        // The route's pattern, such as `/api/issues/:id`: the path itself can name a workspace.
        route: (request?.route as { path?: string } | undefined)?.path,
      });
    }
    if (exception instanceof RateLimitedException || exception instanceof ServerBusyException) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    }
    const { replayed, ...fields } = (typeof exception === 'object' && exception && refusedWrites.get(exception)) || {};
    if (replayed) response.setHeader(REPLAYED_HEADER, 'true');
    response.status(status).json({ ...body, ...fields, requestId } satisfies ApiError);
  }

  private describe(exception: unknown): { status: number; body: Omit<ApiError, 'requestId'> } {
    if (exception instanceof ValidationException) {
      return {
        status: exception.getStatus(),
        body: { code: 'validation_failed', message: exception.message, issues: exception.issues },
      };
    }
    if (!(exception instanceof HttpException)) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        body: { code: 'internal_error', message: 'Internal server error' },
      };
    }
    const status = exception.getStatus();
    if (exception instanceof DescriptionConflictException) {
      return {
        status,
        body: { code: 'conflict', message: exception.message, current_version: exception.currentVersion },
      };
    }
    if (exception instanceof CreatedEarlierException) {
      return { status, body: { code: 'conflict', message: exception.message, resource_id: exception.resourceId } };
    }
    if (exception instanceof IdempotencyKeyReusedException) {
      return {
        status,
        body: { code: 'idempotency_key_reused', message: exception.message, resource_id: exception.resourceId },
      };
    }
    // The body parser's limit (sync-protocol.md, "Request errors": over 4 MB is `400 bad_request`).
    if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: { code: 'bad_request', message: 'The request body is too large' },
      };
    }
    if (status === HttpStatus.NOT_FOUND) return { status, body: { code: 'not_found', message: 'Not found' } };
    const code = codeByStatus[status] ?? (status >= 500 ? 'internal_error' : 'bad_request');
    return { status, body: { code, message: exception.message } };
  }
}
