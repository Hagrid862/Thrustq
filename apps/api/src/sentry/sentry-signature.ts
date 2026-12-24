import { createHmac, timingSafeEqual } from 'node:crypto';
import { decryptWebhookSecret, encryptWebhookSecret } from '../webhook/webhook-secret.js';

/** The header Sentry signs a delivery with: the HMAC-SHA256 of the body in hex, keyed with the client secret. */
export const SENTRY_SIGNATURE_HEADER = 'sentry-hook-signature';

export function verifySentrySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  const given = /^[0-9a-f]{64}$/i.exec(header ?? '')?.[0];
  if (!given) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(Buffer.from(given, 'hex'), expected);
}

// Stored as a webhook's secret is (`webhook-secret.ts`), bound to the integration, apart from the other kinds.
const owner = (integrationId: string) => `sentry-integration:${integrationId}`;

export const encryptSentrySecret = (key: Buffer, integrationId: string, secret: string): Buffer =>
  encryptWebhookSecret(key, owner(integrationId), secret);

export const decryptSentrySecret = (key: Buffer, integrationId: string, stored: Buffer): string | null =>
  decryptWebhookSecret(key, owner(integrationId), stored);
