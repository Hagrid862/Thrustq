import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';
import { type DigestEmailContent, digestEmail } from './digest-email.js';
import { type InvitationEmailContent, invitationEmail } from './invitation-email.js';
import { MailTransport } from './mail-transport.js';
import { type SignInEmailContent, signInEmail } from './sign-in-email.js';
import { type WebhookDisabledEmailContent, webhookDisabledEmail } from './webhook-disabled-email.js';

export interface SignInEmail extends SignInEmailContent {
  /** One address, already validated by the caller. */
  to: string;
}

export interface InvitationEmail extends InvitationEmailContent {
  /** One address, already validated by the caller. */
  to: string;
}

export interface NotificationDigestEmail extends DigestEmailContent {
  /** One address, already validated by the caller. */
  to: string;
}

export interface WebhookDisabledEmail extends WebhookDisabledEmailContent {
  /** One address, already validated by the caller. */
  to: string;
}

// Only the local transport can run without EMAIL_FROM (see the configuration), and it sends nothing.
const LOCAL_SENDER = 'Thrustq <no-reply@localhost>';

/** Every email the API sends. One method per email, so callers never build subjects or bodies. */
@Injectable()
export class MailService {
  private readonly from: string;

  constructor(
    private readonly transport: MailTransport,
    @Inject(CONFIG) config: Config,
  ) {
    this.from = config.EMAIL_FROM ?? LOCAL_SENDER;
  }

  /**
   * Sends the link and the code right away: they are never queued or stored (ADR 0003). Throws `MailDeliveryError`
   * when the email isn't accepted.
   */
  async sendSignInEmail({ to, ...content }: SignInEmail): Promise<void> {
    await this.transport.send({ from: this.from, to, ...signInEmail(content) });
  }

  /**
   * Sends an invitation (D18). Unlike the sign-in email it is sent by the queue's worker, which retries when this
   * throws `MailDeliveryError`.
   */
  async sendInvitationEmail({ to, ...content }: InvitationEmail): Promise<void> {
    await this.transport.send({ from: this.from, to, ...invitationEmail(content) });
  }

  /**
   * Sends the digest of unread notifications (P11). Sent by the digest job, which puts the notifications back for the
   * next run when this throws `MailDeliveryError`.
   */
  async sendNotificationDigest({ to, ...content }: NotificationDigestEmail): Promise<void> {
    await this.transport.send({ from: this.from, to, ...digestEmail(content) });
  }

  /** Tells an owner that the server turned a webhook off (P13). Sent by the webhook delivery, once per owner. */
  async sendWebhookDisabledEmail({ to, ...content }: WebhookDisabledEmail): Promise<void> {
    await this.transport.send({ from: this.from, to, ...webhookDisabledEmail(content) });
  }
}
