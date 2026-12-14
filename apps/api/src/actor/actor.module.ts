import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { ActorGuard } from './actor.guard.js';
import { ActorResolver, HttpActorResolver, SessionActorResolver } from './actor-resolver.js';
import { OriginGuard } from './origin.guard.js';
import { TokenActorResolver } from './token-actor-resolver.js';
import { TokenScopeGuard } from './token-scope.guard.js';

/**
 * Who sent a request: the session cookie (`SessionActorResolver`) or an API token (`TokenActorResolver`, `Authorization:
 * Bearer`). `AppModule` makes `OriginGuard`, `ActorGuard` and `TokenScopeGuard` global, so every route needs a person
 * unless it is `@Public()`, and a token has only the scope it was made with.
 */
@Module({
  imports: [AuthModule, RateLimitModule],
  providers: [
    SessionActorResolver,
    TokenActorResolver,
    { provide: ActorResolver, useClass: HttpActorResolver },
    ActorGuard,
    OriginGuard,
    TokenScopeGuard,
  ],
  exports: [ActorResolver, ActorGuard, OriginGuard, TokenScopeGuard],
})
export class ActorModule {}
