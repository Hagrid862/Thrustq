import { Logger } from '@nestjs/common';
import { MailDeliveryError, type MailMessage, MailTransport } from './mail-transport.js';

const ENDPOINT = 'https://api.resend.com/emails';
// The sign-in email is sent inside the request (ADR 0003), so someone is waiting.
const TIMEOUT_MS = 10_000;

// What is copied from Resend's answers into logs and errors: short identifiers, never free text, which could quote
// the request.
const ERROR_NAME = /^[a-z_]{1,64}$/;
const EMAIL_ID = /^[\w-]{1,64}$/;

async function readField(response: Response, field: 'id' | 'name', allowed: RegExp): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => undefined);
  const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[field] : undefined;
  return typeof value === 'string' && allowed.test(value) ? value : undefined;
}

/**
 * Sends through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email). One plain request, so
 * no SDK. No retries: the caller decides, and for sign-in the person asks for a new email (ADR 0003).
 */
export class ResendMailTransport extends MailTransport {
  private readonly logger = new Logger(ResendMailTransport.name);

  constructor(private readonly apiKey: string) {
    super();
  }

  async send({ from, to, subject, text, html, headers }: MailMessage): Promise<void> {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
          // Resend answers 403 to a request without one.
          'user-agent': 'thrustq-api',
        },
        body: JSON.stringify({ from, to: [to], subject, text, html, ...(headers && { headers }) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new MailDeliveryError(timedOut ? 'Resend did not answer in time' : 'Resend could not be reached');
    }
    if (!response.ok) {
      const name = await readField(response, 'name', ERROR_NAME);
      throw new MailDeliveryError(`Resend refused the email: HTTP ${response.status}${name ? ` ${name}` : ''}`);
    }
    // The ID finds this email in Resend's dashboard.
    this.logger.log({ message: 'Email accepted by Resend', emailId: await readField(response, 'id', EMAIL_ID) });
  }
}
