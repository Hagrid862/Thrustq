import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// Webhooks (epic #56, issue #440, decisions P12 to P14 of the post-MVP roadmap). This file is the management side:
// owners make, list, change, delete and rotate webhooks through plain endpoints, online. Delivery is #443 and the
// settings page #446 (the delivery log, the test event, the redelivery and the takeover). Webhooks don't sync: like API
// tokens they are settings data, read through these endpoints only.

/**
 * What a webhook can ask to be told about (P12). The issue and comment events come from the Activity; the others (#713)
 * from the change log. A project has `updated` only: `project.created` and a deletion of one don't exist.
 */
export const webhookEventSchema = z.enum([
  'issue.created',
  'issue.updated',
  'issue.moved',
  'issue.deleted',
  'comment.created',
  'comment.updated',
  'comment.deleted',
  'project.updated',
  'milestone.created',
  'milestone.updated',
  'milestone.deleted',
  'project_update.created',
  'project_update.updated',
  'project_update.deleted',
  'project_update_comment.created',
  'project_update_comment.updated',
  'project_update_comment.deleted',
  'initiative.created',
  'initiative.updated',
  'initiative.deleted',
  'initiative_update.created',
  'initiative_update.updated',
  'initiative_update.deleted',
  'document.created',
  'document.updated',
  'document.deleted',
  'document_comment.created',
  'document_comment.updated',
  'document_comment.deleted',
  'cycle.created',
  'cycle.updated',
  'cycle.deleted',
]);

export type WebhookEvent = z.infer<typeof webhookEventSchema>;

/**
 * What is sent: Thrustq's signed JSON, or a short message in the shape a Slack, Discord or Microsoft Teams incoming
 * webhook takes (#707). It is chosen when the webhook is made and never changes.
 */
export const webhookFormatSchema = z.enum(['json', 'slack', 'discord', 'teams']);

export type WebhookFormat = z.infer<typeof webhookFormatSchema>;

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

/**
 * `POST /api/webhooks`. `teamId` null (or left out) is the whole workspace, `format` left out is `json`. A chat webhook
 * leaves out private projects and private teams' projects unless `includePrivate` is true; a `json` one sends what
 * its maker sees, as ever.
 */
export const createWebhookSchema = z.strictObject({
  url: webhookUrlSchema,
  events: webhookEventsSchema,
  teamId: z.uuid().nullable().optional(),
  format: webhookFormatSchema.optional(),
  includePrivate: z.boolean().optional(),
});

export type CreateWebhook = z.infer<typeof createWebhookSchema>;

/**
 * `PATCH /api/webhooks/{webhookId}`: any of the fields, at least one. `enabled: true` turns a webhook back on and
 * clears its `disabledReason`; `enabled: false` is a manual pause with no reason, which keeps what waits to be sent.
 * Turning on a webhook that someone who is no longer an owner made, or set the address or secret of, stands the
 * signed-in owner in for them, so it needs `confirmedUrl`: the address they checked. Without it, or with another, it
 * is a 409.
 */
export const updateWebhookSchema = z
  .strictObject({
    url: webhookUrlSchema,
    events: webhookEventsSchema,
    teamId: z.uuid().nullable(),
    enabled: z.boolean(),
    includePrivate: z.boolean(),
    /** Not a field of the webhook: see above. */
    confirmedUrl: z.string().max(WEBHOOK_URL_MAX_LENGTH),
  })
  .partial()
  .refine((value) => Object.keys(value).some((key) => key !== 'confirmedUrl'), 'Change at least one field');

export type UpdateWebhook = z.infer<typeof updateWebhookSchema>;

/**
 * `disabledReason` when an owner who set the address or the secret is no longer one. Shared, because the web app asks
 * before it turns such a webhook on again.
 */
export const WEBHOOK_EDITOR_NOT_OWNER_REASON =
  "Someone who set this webhook's address or secret is no longer an owner of the workspace. Check the address and rotate the secret before you turn it on.";

/** One webhook as an owner sees it. Never the secret, in any form. */
export const webhookSchema = z.object({
  id: z.uuid(),
  /** The address of a chat webhook holds its secret: only its host, last 4 characters and a fingerprint are here. */
  url: z.string(),
  format: webhookFormatSchema,
  /** Whether a chat webhook sends issues of private projects and teams. False for `json`, which this does not narrow. */
  includePrivate: z.boolean(),
  events: z.array(webhookEventSchema),
  /** Null: the whole workspace. */
  teamId: z.uuid().nullable(),
  enabled: z.boolean(),
  /** Why it was turned off by the server (P12, P13). Null while enabled, and for a pause by an owner. */
  disabledReason: z.string().nullable(),
  /** The owner whose visibility the webhook acts with (P12). */
  createdById: z.uuid(),
  /** Who last set the address and the secret. Like the maker, they answer for them: null when not recorded. */
  urlSetById: z.uuid().nullable(),
  signingKeySetById: z.uuid().nullable(),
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

/**
 * What a delivery can carry: the events a webhook subscribes to, and `ping`, the test event of "Send test event" (#446).
 * `ping` is not in `webhookEventSchema`: nobody subscribes to it, it is only ever sent on request.
 */
export const webhookDeliveryEventSchema = z.enum([...webhookEventSchema.options, 'ping']);

export type WebhookDeliveryEvent = z.infer<typeof webhookDeliveryEventSchema>;

/** How many deliveries the log of a webhook lists (the newest). */
export const WEBHOOK_DELIVERY_LOG_SIZE = 50;

/**
 * Where a delivery came from (#446): the schedule of the change log (with its retries), a "Redeliver" of an event, or a
 * "Send test event". Only the schedule retries and counts toward the 20 events in a row that turn a webhook off.
 */
export const webhookDeliveryOriginSchema = z.enum(['schedule', 'redeliver', 'ping']);

export type WebhookDeliveryOrigin = z.infer<typeof webhookDeliveryOriginSchema>;

/**
 * Where a delivery stands:
 * - `waiting`: not sent yet (the first try, a retry that is due later, or a request that is being made).
 * - `delivered`: the receiver answered with a `2xx`.
 * - `failed`: the attempt failed (see `error`); a scheduled one may have a later attempt, which is its own entry.
 * - `skipped`: not sent, for a reason that is not the receiver's (the webhook was turned off, the event is gone or the
 *   creator can't see it).
 */
export const webhookDeliveryStateSchema = z.enum(['waiting', 'delivered', 'failed', 'skipped']);

export type WebhookDeliveryState = z.infer<typeof webhookDeliveryStateSchema>;

/**
 * One attempt to deliver one event, as the log shows it (#446). Never a body, a signature, the secret or what the
 * receiver answered: `error` is a fixed reason (`http_500`, `timeout`, `blocked:address_not_allowed`, `skipped:gone`, …).
 */
export const webhookDeliverySchema = z.object({
  /** The id of the attempt: what the receiver reads in `Thrustq-Delivery`. */
  id: z.uuid(),
  /** The id of the event: the same in every attempt of it, and what the receiver deduplicates on. */
  eventId: z.uuid(),
  eventType: webhookDeliveryEventSchema,
  /** 1 for the first try. A redelivery and a test event have their own number and are never retried. */
  attempt: z.number().int().min(1),
  origin: webhookDeliveryOriginSchema,
  state: webhookDeliveryStateSchema,
  /** The status the receiver answered with, or null when there was no answer. */
  statusCode: z.number().int().nullable(),
  error: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  /** When the entry was made (it is due at the same time, for a first try, a redelivery and a test). */
  createdAt: timestampSchema,
  /** When the request was made. Null while `waiting`, and on an entry from before this field existed. */
  attemptedAt: timestampSchema.nullable(),
  /** When the next attempt is due. Null once there is none. */
  nextAttemptAt: timestampSchema.nullable(),
});

export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

/** `GET /api/webhooks/{webhookId}/deliveries`: the newest `WEBHOOK_DELIVERY_LOG_SIZE`, newest first. */
export const webhookDeliveryListSchema = z.object({ deliveries: z.array(webhookDeliverySchema) });

export type WebhookDeliveryList = z.infer<typeof webhookDeliveryListSchema>;

/** `POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver`. */
export const webhookDeliveryParamsSchema = z.object({ webhookId: z.uuid(), deliveryId: z.uuid() });

export type WebhookDeliveryParams = z.infer<typeof webhookDeliveryParamsSchema>;
