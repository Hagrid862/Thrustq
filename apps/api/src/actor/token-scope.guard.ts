import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RequestUser } from './actor-resolver.js';

const SESSION_ONLY = Symbol('session-only');
const READS = Symbol('reads');

/**
 * The route, or every route of the controller, works only with the browser session. A request with an API token is
 * refused with 403, whatever its scope. Token management carries it: a token can't make, list or revoke tokens.
 */
export const SessionOnly = () => SetMetadata(SESSION_ONLY, true);

/**
 * The route only reads, though its method is not `GET`: a token with `read` scope may call it. Without this a `POST`,
 * `PUT`, `PATCH` or `DELETE` needs `read_write`, so forgetting it fails safe.
 */
export const Reads = () => SetMetadata(READS, true);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * What an API token may do on a route (global, `AppModule`, after `ActorGuard`). A request with the session cookie
 * passes untouched. A token request is `403 forbidden` when the route is `@SessionOnly()`, or when it changes data
 * and the token has `read` scope. Who the token's owner is, and what they may see or do, is decided as for the cookie
 * (the permission rule): a token never has more.
 */
@Injectable()
export class TokenScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const token = request.user?.token;
    if (!token) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SESSION_ONLY, targets)) {
      throw new ForbiddenException('This needs a browser session, not an API token');
    }
    if (token.scope === 'read_write') return true;
    if (SAFE_METHODS.has(request.method) || this.reflector.getAllAndOverride<boolean>(READS, targets)) return true;
    throw new ForbiddenException('This API token can only read');
  }
}
