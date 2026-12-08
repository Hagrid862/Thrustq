import { Module } from '@nestjs/common';
import { CONFIG } from '../config/config.js';
import { ActorGuard } from './actor.guard.js';
import { ActorResolver, actorResolverFor } from './actor-resolver.js';

/** Who sent a request. Import it with `ActorGuard` on a route. #82 swaps the resolver for the session's. */
@Module({
  providers: [{ provide: ActorResolver, inject: [CONFIG], useFactory: actorResolverFor }, ActorGuard],
  exports: [ActorResolver, ActorGuard],
})
export class ActorModule {}
