import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { WorkspaceController } from './workspace.controller.js';
import { WorkspaceService } from './workspace.service.js';

/** `POST /api/workspaces` (F1). `AuthModule` uses the exported service for `canCreateWorkspace` of `GET /api/auth/me`. */
@Module({
  imports: [PermissionModule],
  controllers: [WorkspaceController],
  providers: [WorkspaceService],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
