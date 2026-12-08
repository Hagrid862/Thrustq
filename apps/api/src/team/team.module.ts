import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { TeamController } from './team.controller.js';
import { TeamService } from './team.service.js';

/** `GET /api/teams/…/removal-impact`, the dry run of removing a team member (F15). */
@Module({
  imports: [PermissionModule],
  controllers: [TeamController],
  providers: [TeamService],
})
export class TeamModule {}
