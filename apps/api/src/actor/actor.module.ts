import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ActorGuard } from './actor.guard.js';
import { ActorResolver, SessionActorResolver } from './actor-resolver.js';
import { OriginGuard } from './origin.guard.js';

/**
 * Who sent a request: the session cookie (`SessionActorResolver`). `AppModule` makes `OriginGuard` and `ActorGuard`
 * global, so every route needs a session unless it is `@Public()`.
 */
@Module({
  imports: [AuthModule],
  providers: [{ provide: ActorResolver, useClass: SessionActorResolver }, ActorGuard, OriginGuard],
  exports: [ActorResolver, ActorGuard, OriginGuard],
})
export class ActorModule {}
