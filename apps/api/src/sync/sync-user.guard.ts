import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { SYNC_USER_HEADER } from '@thrustq/shared';
import type { Request } from 'express';
import type { RequestUser } from '../actor/actor-resolver.js';

/**
 * A client says which person it syncs for. A browser's cookie can change under an open tab (someone else signs in), so
 * a request naming another person than the session's is `401`, as if there were no session: nothing runs and nothing is
 * read. Before the membership check on purpose: its `404` would make the client delete its copy. A client that names
 * nobody is served (an open tab older than this check). Runs after `ActorGuard`.
 */
@Injectable()
export class SyncUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers, user } = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const named = headers[SYNC_USER_HEADER];
    if (named !== undefined && named !== user?.userId) throw new UnauthorizedException('Sign in to continue');
    return true;
  }
}
