import { Module } from '@nestjs/common';
import { PermissionModule } from '../permission/permission.module.js';
import { WorkspaceController } from './workspace.controller.js';
import { WorkspaceService } from './workspace.service.js';
import { WorkspaceMemberController } from './workspace-member.controller.js';
import { WorkspaceMemberService } from './workspace-member.service.js';

/** `POST /api/workspaces` (F1) and the removal dry run of a member (F15). `AuthModule` uses the exported service for `canCreateWorkspace` of `GET /api/auth/me`. */
@Module({
  imports: [PermissionModule],
  controllers: [WorkspaceController, WorkspaceMemberController],
  providers: [WorkspaceService, WorkspaceMemberService],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
