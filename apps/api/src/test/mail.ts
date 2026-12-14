import type { INestApplicationContext } from '@nestjs/common';
import { LocalMailTransport } from '../mail/local.transport.js';
import { type MailMessage, MailTransport } from '../mail/mail-transport.js';

// Reading what the app under test "sent". Works with an app or a testing module that includes `MailModule`.

/** The messages the local transport holds, oldest first. */
export function sentEmails(app: INestApplicationContext): readonly MailMessage[] {
  const transport = app.get(MailTransport, { strict: false });
  if (!(transport instanceof LocalMailTransport)) throw new Error('Tests must run with the local mail transport');
  return transport.sent;
}

/** The latest sign-in email to `to`, with the link and the code a person would use from it. */
export function lastSignInEmail(app: INestApplicationContext, to: string) {
  const message = sentEmails(app).findLast((sent) => sent.to === to);
  const link = message?.text.match(/^https?:\/\/\S+$/m)?.[0];
  const code = message?.text.match(/^\d{6}$/m)?.[0];
  if (!message || !link || !code) throw new Error('No sign-in email was sent to that address');
  return { message, link, code };
}

/** The latest invitation email to `to`, with the link a person would open from it. */
export function lastInvitationEmail(app: INestApplicationContext, to: string) {
  const message = sentEmails(app).findLast((sent) => sent.to === to && sent.subject.includes('invited you'));
  const link = message?.text.match(/^https?:\/\/\S+$/m)?.[0];
  if (!message || !link) throw new Error('No invitation email was sent to that address');
  return { message, link, token: new URL(link).hash.replace('#token=', '') };
}
