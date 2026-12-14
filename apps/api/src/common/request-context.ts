import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

declare global {
  namespace Express {
    interface Locals {
      /** Set by `requestContext` for every request. */
      requestId?: string;
    }
  }
}

export const REQUEST_ID_HEADER = 'x-request-id';

// An incoming ID (for example from a proxy) is kept only if it is short and harmless to log.
const SAFE_REQUEST_ID = /^[\w.-]{1,64}$/;

const logger = new Logger('Http');

/**
 * Gives each request an ID (the `x-request-id` header, in error bodies and in the logs) and logs one line when the
 * response is sent. The line has the method, the path without the query string, the status and the duration. It
 * never has headers, the query string or the body: they can carry tokens, cookies and sign-in codes.
 */
export function requestContext(request: Request, response: Response, next: NextFunction) {
  const incoming = request.get(REQUEST_ID_HEADER);
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  response.locals.requestId = requestId;
  response.setHeader(REQUEST_ID_HEADER, requestId);

  // `request.path` is relative to where a handler is mounted (Nest's 404 handler sees `/nope`, not `/api/nope`), so
  // take the original URL, read before anything rewrites it, without the query string.
  const path = request.originalUrl.split('?', 1)[0];
  const start = performance.now();
  response.on('finish', () => {
    logger.log({
      requestId,
      method: request.method,
      path,
      status: response.statusCode,
      durationMs: Math.round(performance.now() - start),
    });
  });
  next();
}
