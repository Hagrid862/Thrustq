import { Module } from '@nestjs/common';
import { InvitedAddress } from '../auth/invited-address.js';
import { MailModule } from '../mail/mail.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { InvitationController } from './invitation.controller.js';
import { InvitationService } from './invitation.service.js';
import { InvitationEligibility } from './invitation-eligibility.js';
import { InvitationEmailWorker } from './invitation-email.worker.js';

/**
 * Invitations (F2, D18): `/api/invitations` for owners, the worker that makes the token and sends the email, and the
 * `InvitedAddress` rule that sign-in asks (so `AuthModule` imports this module, not the other way around).
 */
@Module({
  imports: [MailModule, PermissionModule, RateLimitModule],
  controllers: [InvitationController],
  providers: [InvitationService, InvitationEmailWorker, { provide: InvitedAddress, useClass: InvitationEligibility }],
  exports: [InvitedAddress],
})
export class InvitationModule {}
