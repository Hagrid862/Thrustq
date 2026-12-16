import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { PermissionModule } from '../permission/permission.module.js';
import { ProjectController } from './project.controller.js';
import { ProjectService } from './project.service.js';

/**
 * `POST /api/projects/…/access-impact`, the dry run of making a project private or public (F5), and
 * `GET /api/projects/…/members/…/removal-impact`, the one of removing a member (F15).
 */
@Module({
  imports: [ClockModule, PermissionModule],
  controllers: [ProjectController],
  providers: [ProjectService],
})
export class ProjectModule {}
