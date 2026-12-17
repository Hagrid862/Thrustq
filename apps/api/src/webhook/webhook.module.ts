import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { CONFIG } from '../config/config.js';
import { IssueApiModule } from '../issue-api/issue-api.module.js';
import { MailModule } from '../mail/mail.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { WebhookController } from './webhook.controller.js';
import { WebhookService } from './webhook.service.js';
import { createWebhookSender, WEBHOOK_SENDER, WebhookDelivery } from './webhook-delivery.service.js';
import { WebhookManual } from './webhook-manual.service.js';
import { WebhookPayloads } from './webhook-payload.js';
import { deriveWebhookSecretKey, WEBHOOK_SECRET_KEY } from './webhook-secret.js';

/**
 * Webhooks (epic #56): `/api/webhooks` for owners (#440), the key that encrypts their signing secrets (derived from
 * `SIGN_IN_CODE_SECRET`), and the delivery of events (#443): the scheduled job that reads the change log, signs and
 * sends, retries, and turns a webhook off, and the delivery log with "Redeliver" and "Send test event" (#446).
 */
@Module({
  imports: [PermissionModule, IssueApiModule, MailModule, ClockModule, RateLimitModule],
  controllers: [WebhookController],
  providers: [
    WebhookService,
    WebhookManual,
    WebhookPayloads,
    WebhookDelivery,
    { provide: WEBHOOK_SECRET_KEY, inject: [CONFIG], useFactory: deriveWebhookSecretKey },
    { provide: WEBHOOK_SENDER, inject: [CONFIG], useFactory: createWebhookSender },
  ],
  exports: [WEBHOOK_SECRET_KEY, WebhookDelivery],
})
export class WebhookModule {}
