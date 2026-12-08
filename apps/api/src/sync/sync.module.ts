import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { PushService } from './push.service.js';
import { SyncController } from './sync.controller.js';

/** `POST /api/sync/push` and its mutation handlers. Pull comes with #155. */
@Module({
  imports: [ActorModule, PermissionModule],
  controllers: [SyncController],
  providers: [PushService],
})
export class SyncModule {}
