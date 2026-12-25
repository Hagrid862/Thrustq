import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { WebhookModule } from '../webhook/webhook.module.js';
import { SentrySettingsController, SentryWebhookController } from './sentry.controller.js';
import { SentrySettings } from './sentry-settings.service.js';
import { SentryWebhookService } from './sentry-webhook.service.js';

/**
 * The Sentry integration (#707): alerts make issues. `WebhookModule` gives the key that encrypts the client secret.
 */
@Module({
  imports: [ClockModule, PermissionModule, RateLimitModule, WebhookModule],
  controllers: [SentrySettingsController, SentryWebhookController],
  providers: [SentrySettings, SentryWebhookService],
})
export class SentryModule {}
