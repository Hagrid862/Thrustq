import { Module } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';
import { LocalMailTransport } from './local.transport.js';
import { MailService } from './mail.service.js';
import { MailTransport } from './mail-transport.js';
import { ResendMailTransport } from './resend.transport.js';

function createTransport(config: Config): MailTransport {
  if (config.MAIL_TRANSPORT === 'local') return new LocalMailTransport();
  // The configuration requires the key with this transport.
  if (!config.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  return new ResendMailTransport(config.RESEND_API_KEY);
}

/** Import it where you send email, and inject `MailService`. */
@Module({
  providers: [{ provide: MailTransport, inject: [CONFIG], useFactory: createTransport }, MailService],
  exports: [MailService],
})
export class MailModule {}
