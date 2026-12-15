import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { CONFIG } from '../config/config.js';
import { MailModule } from '../mail/mail.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { NotificationDigest } from './notification-digest.js';
import { UnsubscribeController } from './unsubscribe.controller.js';
import { UnsubscribeService } from './unsubscribe.service.js';
import { deriveUnsubscribeKey, UNSUBSCRIBE_KEY } from './unsubscribe-token.js';

/**
 * The email digest of unread notifications and its one-click unsubscribe (#445, P11). The job that makes the links and
 * the route that checks them live here and share one key (`UNSUBSCRIBE_KEY`).
 */
@Module({
  imports: [ClockModule, MailModule, PermissionModule, RateLimitModule],
  controllers: [UnsubscribeController],
  providers: [
    NotificationDigest,
    UnsubscribeService,
    { provide: UNSUBSCRIBE_KEY, inject: [CONFIG], useFactory: deriveUnsubscribeKey },
  ],
})
export class NotificationDigestModule {}
