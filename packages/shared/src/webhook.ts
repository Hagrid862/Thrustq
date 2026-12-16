import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// Webhooks (epic #56, issue #440, decisions P12 to P14 of the post-MVP roadmap). This file is the management side:
// owners make, list, change, delete and rotate webhooks through plain endpoints, online. Delivery is #443 and the
// settings page #446. Webhooks don't sync: like API tokens they are settings data, read through these endpoints only.

/** What a webhook can ask to be told about (P12). */
export const webhookEventSchema = z.enum([
  'issue.created',
  'issue.updated',
  'issue.moved',
  'comment.created',
  'comment.updated',
  'comment.deleted',
]);

export type WebhookEvent = z.infer<typeof webhookEventSchema>;

/** The longest `url`, in characters. */
export const WEBHOOK_URL_MAX_LENGTH = 2048;

/**
 * What every signing secret starts with. Public on purpose, so a secret scanner can find a leaked one; the rest is 32
 * random bytes as base64url (43 characters, 49 in all).
 */
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

/** The shape of every signing secret. */
export const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9_-]{43}$/;

/** The longest `disabled_reason` the database accepts. The text itself is the delivery code's to write (#443). */
export const WEBHOOK_DISABLED_REASON_MAX_LENGTH = 500;

/** A shape check only: the environment decides the scheme (https in production, `http://localhost` in development). */
const webhookUrlSchema = z
  .string()
  .max(WEBHOOK_URL_MAX_LENGTH)
  .refine((value) => URL.canParse(value), 'Must be an absolute URL');

const webhookEventsSchema = z
  .array(webhookEventSchema)
  .min(1)
  .max(webhookEventSchema.options.length)
  .refine((events) => new Set(events).size === events.length, 'Each event can be listed once');

/** `POST /api/webhooks`. `teamId` null (or left out) is the whole workspace. */
export const createWebhookSchema = z.strictObject({
  url: webhookUrlSchema,
  events: webhookEventsSchema,
  teamId: z.uuid().nullable().optional(),
});

export type CreateWebhook = z.infer<typeof createWebhookSchema>;

/**
 * `PATCH /api/webhooks/{webhookId}`: any of the fields, at least one. `enabled: true` turns a webhook back on and
 * clears its `disabledReason`; `enabled: false` is a manual pause with no reason.
 */
export const updateWebhookSchema = z
  .strictObject({
    url: webhookUrlSchema,
    events: webhookEventsSchema,
    teamId: z.uuid().nullable(),
    enabled: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field');

export type UpdateWebhook = z.infer<typeof updateWebhookSchema>;

/** One webhook as an owner sees it. Never the secret, in any form. */
export const webhookSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  events: z.array(webhookEventSchema),
  /** Null: the whole workspace. */
  teamId: z.uuid().nullable(),
  enabled: z.boolean(),
  /** Why it was turned off by the server (P12, P13). Null while enabled, and for a pause by an owner. */
  disabledReason: z.string().nullable(),
  /** The owner whose visibility the webhook acts with (P12). */
  createdById: z.uuid(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Webhook = z.infer<typeof webhookSchema>;

/** The answer to `POST /api/webhooks` and to the rotation. `secret` is shown once: only its encrypted form is kept. */
export const webhookWithSecretSchema = z.object({
  webhook: webhookSchema,
  secret: z.string().regex(WEBHOOK_SECRET_PATTERN),
});

export type WebhookWithSecret = z.infer<typeof webhookWithSecretSchema>;

/** `GET /api/webhooks`: the workspace's webhooks, newest first. */
export const webhookListSchema = z.object({ webhooks: z.array(webhookSchema) });

export type WebhookList = z.infer<typeof webhookListSchema>;

/** `PATCH`, `DELETE` and the rotation: `/api/webhooks/{webhookId}`. */
export const webhookParamsSchema = z.object({ webhookId: z.uuid() });

export type WebhookParams = z.infer<typeof webhookParamsSchema>;
