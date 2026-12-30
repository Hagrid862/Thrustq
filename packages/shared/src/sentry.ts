import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// The Sentry integration (#707): Sentry's alert webhook makes an issue in one project of the workspace. The guide is
// docs/guides/sentry.md. Plain endpoints, online only; nothing of it syncs.

/** The longest client secret taken. Sentry's are 64 characters. */
export const SENTRY_SECRET_MAX_LENGTH = 200;

export const sentryIntegrationSchema = z.object({
  id: z.uuid(),
  /** The webhook URL to give Sentry. */
  webhookUrl: z.string(),
  /** Where the issues are made. */
  projectId: z.uuid(),
  /** Whether Sentry's client secret is stored. Without it every delivery is refused. The secret is never answered. */
  hasSecret: z.boolean(),
  /** When Sentry last sent a delivery with a valid signature, or `null`. */
  lastDeliveryAt: timestampSchema.nullable(),
  /** Deliveries are refused because the owner who entered the secret is no longer an owner of the workspace. */
  paused: z.boolean(),
  createdAt: timestampSchema,
});
export type SentryIntegration = z.infer<typeof sentryIntegrationSchema>;

/** `GET`, `PUT` and `DELETE /api/integrations/sentry`: `null` while the workspace has none. */
export const sentryIntegrationStateSchema = z.object({ integration: sentryIntegrationSchema.nullable() });
export type SentryIntegrationState = z.infer<typeof sentryIntegrationStateSchema>;

/** `PUT /api/integrations/sentry`. `clientSecret` left out keeps the stored one. */
export const saveSentryIntegrationSchema = z.strictObject({
  projectId: z.uuid(),
  clientSecret: z.string().trim().min(8).max(SENTRY_SECRET_MAX_LENGTH).optional(),
});
export type SaveSentryIntegration = z.infer<typeof saveSentryIntegrationSchema>;

export const sentryWebhookParamsSchema = z.object({ integrationId: z.uuid() });
export type SentryWebhookParams = z.infer<typeof sentryWebhookParamsSchema>;

/** What Sentry gets back: the same for every valid delivery. */
export const sentryWebhookAnswerSchema = z.object({ status: z.literal('ok') });
export type SentryWebhookAnswer = z.infer<typeof sentryWebhookAnswerSchema>;
