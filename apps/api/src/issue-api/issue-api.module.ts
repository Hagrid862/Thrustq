import { Module } from '@nestjs/common';
import { ActorModule } from '../actor/actor.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { IssueApiController } from './issue-api.controller.js';
import { IssueReader } from './issue-reader.service.js';
import { IssueSearch } from './issue-search.service.js';
import { IssueWriter } from './issue-writer.service.js';
import { NotificationApiController } from './notification-api.controller.js';
import { NotificationReader } from './notification-reader.service.js';
import { NotificationWriter } from './notification-writer.service.js';
import { TrashController } from './trash.controller.js';
import { TrashPurger } from './trash-purger.service.js';
import { WorkspaceCatalogController } from './workspace-catalog.controller.js';
import { WorkspaceCatalog } from './workspace-catalog.service.js';

/** The HTTP endpoints for issues (#405): read and write for API tokens and agents, through the mutation registry. */
@Module({
  imports: [ActorModule, PermissionModule, RateLimitModule, SyncModule],
  controllers: [IssueApiController, TrashController, WorkspaceCatalogController, NotificationApiController],
  providers: [
    IssueReader,
    IssueSearch,
    IssueWriter,
    NotificationReader,
    NotificationWriter,
    TrashPurger,
    WorkspaceCatalog,
  ],
  // The webhook delivery builds its payloads with the reader, as the webhook's creator (#443). The resource API (#713)
  // writes with the writer, so its mutations are retried and limited as the issue writes are.
  exports: [IssueReader, IssueWriter],
})
export class IssueApiModule {}
