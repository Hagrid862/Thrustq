import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { AttachmentController } from './attachment.controller.js';
import { AttachmentService } from './attachment.service.js';
import { AttachmentStorage } from './attachment-storage.js';
import { DownloadGate } from './download-gate.js';
import { UploadGate } from './upload-gate.js';

/** Files attached to issues and comments (#701). */
@Module({
  imports: [PermissionModule, RateLimitModule],
  controllers: [AttachmentController],
  providers: [AttachmentService, AttachmentStorage, UploadGate, DownloadGate],
})
export class AttachmentModule {}
