import { decryptWebhookSecret, encryptWebhookSecret } from '../webhook/webhook-secret.js';

// The signing secret of an integration is stored as a webhook's is (`webhook-secret.ts`): encrypted with the key derived
// from `SIGN_IN_CODE_SECRET`, with the integration's id as additional data. The prefix keeps it apart from a webhook's.

const owner = (integrationId: string) => `github-integration:${integrationId}`;

export const encryptGithubSecret = (key: Buffer, integrationId: string, secret: string): Buffer =>
  encryptWebhookSecret(key, owner(integrationId), secret);

export const decryptGithubSecret = (key: Buffer, integrationId: string, stored: Buffer): string | null =>
  decryptWebhookSecret(key, owner(integrationId), stored);
