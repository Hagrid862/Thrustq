import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { GithubModule } from '../github/github.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { WebhookModule } from '../webhook/webhook.module.js';
import { GithubAccountController } from './github-account.controller.js';
import { GithubAccountService } from './github-account.service.js';
import { GithubAppController } from './github-app.controller.js';
import { GithubAppService } from './github-app.service.js';
import { GithubAppWebhookController } from './github-app-webhook.controller.js';
import { GithubAppWebhookService } from './github-app-webhook.service.js';
import { GithubClient } from './github-client.js';
import { GithubPullRequests } from './github-pull-requests.service.js';
import { GithubReconcile } from './github-reconcile.service.js';
import { GithubState } from './github-state.js';
import { GithubSyncJob } from './github-sync.job.js';

/**
 * The GitHub App (docs/architecture/github-app.md): registering it, its webhook, issue sync, linkback comments, checks
 * and reviews. Pull requests and pushes go through `GithubEvents`, as the repository webhook's do.
 */
@Module({
  imports: [ClockModule, PermissionModule, RateLimitModule, WebhookModule, GithubModule],
  controllers: [GithubAppController, GithubAccountController, GithubAppWebhookController],
  providers: [
    GithubClient,
    GithubState,
    GithubAppService,
    GithubAccountService,
    GithubAppWebhookService,
    GithubReconcile,
    GithubPullRequests,
    GithubSyncJob,
  ],
})
export class GithubAppModule {}
