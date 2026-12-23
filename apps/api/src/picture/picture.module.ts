import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { PictureController } from './picture.controller.js';
import { PictureService } from './picture.service.js';

/** Avatars and workspace logos (#700). */
@Module({
  imports: [PermissionModule, RateLimitModule],
  controllers: [PictureController],
  providers: [PictureService],
})
export class PictureModule {}
