import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { WebhookModule } from '../webhook/webhook.module.js';
import { GithubEvents } from './github-events.service.js';
import { GithubSettingsController } from './github-settings.controller.js';
import { GithubSettings } from './github-settings.service.js';
import { GithubWebhookController } from './github-webhook.controller.js';
import { GithubWebhookService } from './github-webhook.service.js';

/**
 * The GitHub integration (#693): the repository webhook that links pull requests and commits to issues, and its settings.
 * `WebhookModule` gives the key that encrypts the signing secret.
 */
@Module({
  imports: [ClockModule, PermissionModule, RateLimitModule, WebhookModule],
  controllers: [GithubSettingsController, GithubWebhookController],
  providers: [GithubSettings, GithubEvents, GithubWebhookService],
})
export class GithubModule {}
