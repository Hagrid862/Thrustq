export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Delivers a message. Also the injection token: `MailModule` picks the implementation from the configuration. */
export abstract class MailTransport {
  /** Resolves once the message is accepted for delivery; throws `MailDeliveryError` when it isn't. */
  abstract send(message: MailMessage): Promise<void>;
}

/** A message was not accepted. Its message and stack never carry anything from the email, so they are safe to log. */
export class MailDeliveryError extends Error {
  override readonly name = 'MailDeliveryError';
}
