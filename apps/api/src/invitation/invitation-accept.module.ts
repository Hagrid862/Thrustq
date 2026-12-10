import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { InvitationAcceptController } from './invitation-accept.controller.js';
import { InvitationAcceptService } from './invitation-accept.service.js';

/**
 * Looking up and accepting an invitation (F3). Apart from `InvitationModule` because the lookup asks who is signed in
 * (`ActorModule`), and sign-in (`AuthModule`, which `ActorModule` imports) asks `InvitationModule`.
 */
@Module({
  imports: [ActorModule, PermissionModule, RateLimitModule],
  controllers: [InvitationAcceptController],
  providers: [InvitationAcceptService],
})
export class InvitationAcceptModule {}
