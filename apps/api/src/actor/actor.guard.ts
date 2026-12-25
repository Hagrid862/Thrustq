import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiSecurity } from '@nestjs/swagger';
import type { ApiTokenScope } from '@thrustq/shared';
import type { Request, Response } from 'express';
import { ActorResolver, type RequestUser, scopedWorkspace } from './actor-resolver.js';
import { PersonLimiter } from './person-limiter.js';
import { bearerOf, TokenActorResolver } from './token-actor-resolver.js';

type WithUser = Request & { user?: RequestUser };

const PUBLIC = Symbol('public');

/**
 * Marks a route, or every route of a controller, as open without a session. Everything else needs one: `ActorGuard`
 * runs for every route (`AppModule`). The `Origin` check (`OriginGuard`) still applies to a public route.
 */
export const Public = () =>
  // `public` is not a scheme: `openApiDocument` turns it into "no security".
  applyDecorators(SetMetadata(PUBLIC, true), ApiSecurity('public'));

const ALLOW_API_TOKEN = Symbol('allow-api-token');

/**
 * Lets an API token reach this route (personal access tokens, #404). Tokens are deny-by-default: on every route
 * without this a request with `Authorization: Bearer` is `403`, whatever the token is. `'read'`: any valid token.
 * `'read_write'`: only a token made with that scope; the scope is asked for here, never guessed from the HTTP method.
 *
 * For methods only. It is read from the handler, never from the controller class, so a handler added to a controller
 * that has one open route is not opened by accident. `src/leak-suite/paths.ts` lists every route's reach and
 * `token-reach.spec.ts` fails when a route has a decorator the list doesn't know, or the other way round.
 */
export const AllowApiToken = (scope: ApiTokenScope) =>
  // Either of the two in the OpenAPI contract. A route without this decorator takes the session alone.
  applyDecorators(SetMetadata(ALLOW_API_TOKEN, scope), ApiSecurity('apiToken'), ApiSecurity('session'));

/**
 * For the leak suite's reach test (`token-reach.spec.ts`): the markers of a route found from its classes, without a
 * request. `public` is read from the handler or its controller (as `isPublic` does), `token` from the handler only
 * (as `apiTokenAllowed` does).
 */
export function routeMarkers(
  controller: object,
  handler: object,
): { readonly public: boolean; readonly token: ApiTokenScope | undefined } {
  return {
    public: (Reflect.getMetadata(PUBLIC, handler) ?? Reflect.getMetadata(PUBLIC, controller)) === true,
    token: Reflect.getMetadata(ALLOW_API_TOKEN, handler),
  };
}

/** What the handler of `context` allows an API token to do: undefined when it is cookie-only. */
export function apiTokenAllowed(reflector: Reflector, context: ExecutionContext): ApiTokenScope | undefined {
  return reflector.get<ApiTokenScope | undefined>(ALLOW_API_TOKEN, context.getHandler());
}

/**
 * Answers `401 unauthorized` when nobody is signed in; otherwise puts the person on the request for `@SignedIn()`.
 * Global (`APP_GUARD` in `AppModule`), so a route needs a person unless it is `@Public()`. A route that also lists it
 * in `@UseGuards` gets the person resolved once. In this order:
 *
 * 1. The person is already on the request: pass.
 * 2. `@Public()`: pass. The `Authorization` header is not read, not looked up and not counted.
 * 3. An `Authorization: Bearer` header, even an empty one: the cookie is ignored, whatever happens next, so a broken
 *    token never quietly acts as the browser's user.
 *    - A handler without `@AllowApiToken`: `403 forbidden`, with no lookup, no failure counted and no `last_used_at`.
 *    - Otherwise the token is looked up: malformed, unknown, revoked or expired is `401` with the cookie's body, over a
 *      limit `429`; a `read` token on a `read_write` route is `403`. A valid token or session is counted per person, tokens and the cookie apart
 *      (`PersonLimiter`), before that check, and over the limit the answer is `429`.
 *      A `{workspaceId}` in the path other than the token's workspace is `404` (#716); routes that name a workspace
 *      elsewhere use `scopedWorkspace`.
 * 4. No bearer header: the session cookie. Other `Authorization` schemes are ignored.
 */
@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    private readonly resolver: ActorResolver,
    private readonly tokens: TokenActorResolver,
    private readonly reflector: Reflector,
    private readonly personLimiter: PersonLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<WithUser>();
    if (request.user) return true;
    if (isPublic(this.reflector, context)) return true;
    if (bearerOf(request) !== undefined) {
      const allowed = apiTokenAllowed(this.reflector, context);
      if (!allowed) throw new ForbiddenException('This route needs a browser session, not an API token');
      const tokenUser = await this.tokens.resolve(request);
      if (!tokenUser) throw new UnauthorizedException('Sign in to continue');
      // Counted before the scope check: a read token sent at a write route still cost a lookup.
      await this.personLimiter.count(tokenUser.userId, 'api_token');
      if (allowed === 'read_write' && tokenUser.credential?.scope !== 'read_write') {
        throw new ForbiddenException('This API token can only read');
      }
      request.user = tokenUser;
      // A token reaches one workspace (#716): a route under another one answers as for one that isn't there.
      const { workspaceId } = request.params;
      if (typeof workspaceId === 'string') scopedWorkspace(tokenUser, workspaceId);
      return true;
    }
    const user = await this.resolver.resolve(request, http.getResponse<Response>());
    if (!user) throw new UnauthorizedException('Sign in to continue');
    await this.personLimiter.count(user.userId, 'session');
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
