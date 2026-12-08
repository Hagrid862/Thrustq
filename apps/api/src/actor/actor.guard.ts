import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ActorResolver, type RequestUser } from './actor-resolver.js';

type WithUser = Request & { user?: RequestUser };

/** Answers `401 unauthorized` when nobody is signed in; otherwise puts the person on the request for `@SignedIn()`. */
@Injectable()
export class ActorGuard implements CanActivate {
  constructor(private readonly resolver: ActorResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WithUser>();
    const user = await this.resolver.resolve(request);
    if (!user) throw new UnauthorizedException('Sign in to continue');
    request.user = user;
    return true;
  }
}

/** The signed-in person. Only on routes behind `ActorGuard`. */
export const SignedIn = createParamDecorator((_data: unknown, context: ExecutionContext): RequestUser => {
  const { user } = context.switchToHttp().getRequest<WithUser>();
  if (!user) throw new Error('@SignedIn() needs ActorGuard on the route');
  return user;
});
