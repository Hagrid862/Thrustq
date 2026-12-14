import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ActorResolver, type RequestUser } from './actor-resolver.js';

type WithUser = Request & { user?: RequestUser };

const PUBLIC = Symbol('public');

/**
 * Marks a route, or every route of a controller, as open without a session. Everything else needs one: `ActorGuard`
 * runs for every route (`AppModule`). The `Origin` check (`OriginGuard`) still applies to a public route.
 */
export const Public = () => SetMetadata(PUBLIC, true);

/**
 * Answers `401 unauthorized` when nobody is signed in; otherwise puts the person on the request for `@SignedIn()`.
 * Global (`APP_GUARD` in `AppModule`), so a route needs a session unless it is `@Public()`. A route that also lists it
 * in `@UseGuards` gets the person resolved once.
 */
@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    private readonly resolver: ActorResolver,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<WithUser>();
    if (request.user) return true;
    if (isPublic(this.reflector, context)) return true;
    const user = await this.resolver.resolve(request, http.getResponse<Response>());
    if (!user) throw new UnauthorizedException('Sign in to continue');
    request.user = user;
    return true;
  }
}

/** True when the route of `context` is `@Public()`. */
export function isPublic(reflector: Reflector, context: ExecutionContext): boolean {
  return reflector.getAllAndOverride<boolean>(PUBLIC, [context.getHandler(), context.getClass()]) === true;
}

/** The signed-in person. Only on routes that are not `@Public()`. */
export const SignedIn = createParamDecorator((_data: unknown, context: ExecutionContext): RequestUser => {
  const { user } = context.switchToHttp().getRequest<WithUser>();
  if (!user) throw new Error('@SignedIn() needs a route that is not @Public()');
  return user;
});
