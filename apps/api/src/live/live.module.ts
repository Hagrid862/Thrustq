import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { LiveController } from './live.controller.js';
import { LiveHub } from './live.hub.js';

/** Live updates: `GET /api/live`. */
@Module({
  imports: [ActorModule, PermissionModule],
  controllers: [LiveController],
  providers: [LiveHub],
})
export class LiveModule {}
