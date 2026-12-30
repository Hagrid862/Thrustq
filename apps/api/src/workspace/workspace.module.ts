import { Module } from '@nestjs/common';
import { AttachmentStorage } from '../attachment/attachment-storage.js';
import { PermissionModule } from '../permission/permission.module.js';
import { WorkspaceController } from './workspace.controller.js';
import { WorkspaceService } from './workspace.service.js';
import { WorkspaceExportService } from './workspace-export.service.js';
import { WorkspaceMemberController } from './workspace-member.controller.js';
import { WorkspaceMemberService } from './workspace-member.service.js';

/** `POST /api/workspaces` (F1), the owner's export (#133) and the removal dry run of a member (F15). `AuthModule` uses the exported service for `canCreateWorkspace` of `GET /api/auth/me`. */
@Module({
  imports: [PermissionModule],
  controllers: [WorkspaceController, WorkspaceMemberController],
  providers: [WorkspaceService, WorkspaceMemberService, WorkspaceExportService, AttachmentStorage],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
