import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { PictureController } from './picture.controller.js';
import { PictureService } from './picture.service.js';

/** Avatars and workspace logos (#700). */
@Module({
  imports: [PermissionModule],
  controllers: [PictureController],
  providers: [PictureService],
})
export class PictureModule {}
