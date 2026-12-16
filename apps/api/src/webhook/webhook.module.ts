import { Module } from '@nestjs/common';
import { CONFIG } from '../config/config.js';
import { PermissionModule } from '../permission/permission.module.js';
import { WebhookController } from './webhook.controller.js';
import { WebhookService } from './webhook.service.js';
import { deriveWebhookSecretKey, WEBHOOK_SECRET_KEY } from './webhook-secret.js';

/**
 * Webhooks (epic #56): `/api/webhooks` for owners, and the key that encrypts their signing secrets (derived from
 * `SIGN_IN_CODE_SECRET`). Management only so far; delivery (#443) will read the secrets through the same key.
 */
@Module({
  imports: [PermissionModule],
  controllers: [WebhookController],
  providers: [WebhookService, { provide: WEBHOOK_SECRET_KEY, inject: [CONFIG], useFactory: deriveWebhookSecretKey }],
  exports: [WEBHOOK_SECRET_KEY],
})
export class WebhookModule {}
