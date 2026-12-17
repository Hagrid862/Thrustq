import { Logger } from '@nestjs/common';
import { type MailMessage, MailTransport } from './mail-transport.js';

// Enough to find the latest email, without growing for as long as a development server runs.
const KEPT_MESSAGES = 100;

/**
 * For development and tests: sends nothing, keeps the message and writes it to the log, link and code included, so
 * you can sign in locally. The configuration refuses this transport in production.
 */
export class LocalMailTransport extends MailTransport {
  private readonly logger = new Logger(LocalMailTransport.name);
  private readonly messages: MailMessage[] = [];

  /** The latest messages, oldest first. Tests read them with the helpers in `src/test/mail.ts`. */
  get sent(): readonly MailMessage[] {
    return this.messages;
  }

  async send(message: MailMessage): Promise<void> {
    this.messages.push({ ...message });
    if (this.messages.length > KEPT_MESSAGES) this.messages.shift();
    const headers = Object.entries(message.headers ?? {}).map(([name, value]) => `${name}: ${value}\n`);
    this.logger.log(
      `Not sent (local transport)\nTo: ${message.to}\nSubject: ${message.subject}\n${headers.join('')}\n${message.text}`,
    );
  }
}
