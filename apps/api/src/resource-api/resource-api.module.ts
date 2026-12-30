import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { IssueApiModule } from '../issue-api/issue-api.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { CycleProgressReader } from './cycle-progress.service.js';
import { DocumentApiController } from './document-api.controller.js';
import { InitiativeController } from './initiative.controller.js';
import { IssueActionsController } from './issue-actions.controller.js';
import { IssueActions } from './issue-actions.service.js';
import { NotificationActionsController } from './notification-actions.controller.js';
import { OrganizationController } from './organization.controller.js';
import { PlanningController } from './planning.controller.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';
import { TeamApiController } from './team-api.controller.js';
import { TemplateViewController } from './template-view.controller.js';

/** The HTTP endpoints of everything around issues (#713), for API tokens: reads as the pull, writes as the push. */
@Module({
  imports: [ActorModule, IssueApiModule, PermissionModule],
  controllers: [
    DocumentApiController,
    InitiativeController,
    IssueActionsController,
    NotificationActionsController,
    OrganizationController,
    PlanningController,
    TeamApiController,
    TemplateViewController,
  ],
  providers: [CycleProgressReader, IssueActions, ResourceRows, ResourceWrites],
})
export class ResourceApiModule {}
