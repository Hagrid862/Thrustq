import { decryptWebhookSecret, encryptWebhookSecret } from '../webhook/webhook-secret.js';

// The app's private key, client secret and webhook secret are stored as a webhook's signing secret is
// (`webhook-secret.ts`): encrypted with the key derived from `SIGN_IN_CODE_SECRET`. The workspace and the field are the
// additional data, so a value copied to another row or column does not decrypt. Nothing returns or logs them.

export type AppSecret = 'private_key' | 'client_secret' | 'webhook_secret';

const owner = (workspaceId: string, field: AppSecret) => `github-app:${workspaceId}:${field}`;

export const encryptAppSecret = (key: Buffer, workspaceId: string, field: AppSecret, value: string): Buffer =>
  encryptWebhookSecret(key, owner(workspaceId, field), value);

export const decryptAppSecret = (key: Buffer, workspaceId: string, field: AppSecret, stored: Buffer): string | null =>
  decryptWebhookSecret(key, owner(workspaceId, field), stored);
