import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { ActorGuard } from './actor.guard.js';
import { ActorResolver, SessionActorResolver } from './actor-resolver.js';
import { OriginGuard } from './origin.guard.js';
import { PersonLimiter } from './person-limiter.js';
import { TokenActorResolver } from './token-actor-resolver.js';

/**
 * Who sent a request: the session cookie (`SessionActorResolver`) or an API token (`TokenActorResolver`, `Authorization:
 * Bearer`). `AppModule` makes `OriginGuard` and `ActorGuard` global, so every route needs a person
 * unless it is `@Public()`, and a token reaches only the routes that opt in with `@AllowApiToken`.
 */
@Module({
  imports: [AuthModule, RateLimitModule],
  providers: [
    PersonLimiter,
    TokenActorResolver,
    { provide: ActorResolver, useClass: SessionActorResolver },
    ActorGuard,
    OriginGuard,
  ],
  exports: [PersonLimiter, ActorResolver, TokenActorResolver, ActorGuard, OriginGuard],
})
export class ActorModule {}
