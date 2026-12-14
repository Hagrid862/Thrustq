import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import type { ApiError, ApiErrorCode, ApiErrorIssue } from '@thrustq/shared';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Response } from 'express';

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
 * 409: the description changed since the version the client wrote against (`issue.set_description`, ADR 0002). The body
 * carries the current version, so a client reads the issue again and merges instead of parsing the message.
 */
export class DescriptionConflictException extends ConflictException {
  constructor(readonly currentVersion: number) {
    super('The description changed since it was loaded');
  }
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

/**
 * What the log says about an unexpected error: its stack. A failed query is the exception, because Drizzle's message
 * has the query's parameters (an address, a hash), and the database's own `detail` can name the values of a unique
 * violation. So that case logs the database error's code and message and the call frames, never the parameters.
 */
export function errorForLog(exception: unknown): string {
  if (exception instanceof DrizzleQueryError) {
    const cause = exception.cause as { code?: unknown; message?: unknown } | undefined;
    const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
    const reason = typeof cause?.message === 'string' ? cause.message : 'unknown cause';
    // Only what follows the message: a parameter can have lines that look like frames. A stack that doesn't start
    // with the message (it can't, today) gives no frames at all rather than a guess.
    const stack = exception.stack ?? '';
    const header = `${exception.name}: ${exception.message}`;
    const frames = stack.startsWith(header)
      ? stack
          .slice(header.length)
          .split('\n')
          .filter((line) => line.trimStart().startsWith('at '))
      : [];
    return [`Query failed${code}: ${reason}`, ...frames].join('\n');
  }
  return exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
}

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
    if (status >= 500) {
      // A deliberate HttpException says what happened; anything else needs its stack.
      const error = exception instanceof HttpException ? exception.message : errorForLog(exception);
      this.logger.error({ requestId, error });
    }
    if (exception instanceof RateLimitedException) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    }
    response.status(status).json({ ...body, requestId } satisfies ApiError);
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
