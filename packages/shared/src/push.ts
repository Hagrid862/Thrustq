import { z } from 'zod';

// Web push (#704): a browser's subscription, kept by the server only while the person asked for it. No sync: these
// are plain routes of the browser session.

/** A push service's address. The ones in use are a few hundred characters. */
export const PUSH_ENDPOINT_MAX_LENGTH = 2048;

/** The browsers one person can have push turned on in. A newer one takes the place of the oldest. */
export const PUSH_SUBSCRIPTIONS_PER_PERSON = 10;

/** `PUT /api/push/subscriptions`: what `PushSubscription.toJSON()` holds that the server keeps. */
export const pushSubscriptionSchema = z.strictObject({
  endpoint: z.url().max(PUSH_ENDPOINT_MAX_LENGTH),
  keys: z.strictObject({
    // The browser's P-256 point, uncompressed (65 bytes), and its 16-byte secret, both base64url without padding.
    p256dh: z.string().regex(/^B[\w-]{86}$/),
    auth: z.string().regex(/^[\w-]{22}$/),
  }),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

/** `DELETE /api/push/subscriptions`. */
export const pushEndpointSchema = z.strictObject({ endpoint: z.string().min(1).max(PUSH_ENDPOINT_MAX_LENGTH) });

export type PushEndpoint = z.infer<typeof pushEndpointSchema>;

/** `GET /api/push/config`: the server's public VAPID key, or null when push is not set up. */
export const pushConfigSchema = z.object({ public_key: z.string().nullable() });

export type PushConfig = z.infer<typeof pushConfigSchema>;

export const pushSubscribedSchema = z.object({ status: z.literal('subscribed') });
export const pushUnsubscribedSchema = z.object({ status: z.literal('unsubscribed') });

export type PushSubscribed = z.infer<typeof pushSubscribedSchema>;
export type PushUnsubscribed = z.infer<typeof pushUnsubscribedSchema>;
