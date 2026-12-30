import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { ClockModule } from '../common/clock.js';
import { PermissionModule } from '../permission/permission.module.js';
import { FirstSyncGate } from './first-sync-gate.js';
import { PullService } from './pull.service.js';
import { PushService } from './push.service.js';
import { SyncController } from './sync.controller.js';

/** `POST /api/sync/pull`, and `POST /api/sync/push` with its mutation handlers. */
@Module({
  imports: [ActorModule, ClockModule, PermissionModule],
  controllers: [SyncController],
  providers: [PullService, PushService, FirstSyncGate],
  exports: [PushService],
})
export class SyncModule {}
