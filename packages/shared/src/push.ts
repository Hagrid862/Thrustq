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

// Push to the mobile app (`apps/mobile`): the token Apple (APNs) or Google (FCM) gave a device, kept by the server
// with the API token the app signed in with. Off until the server has the keys of one of them.

/** The devices one person can have push turned on in. A newer one takes the place of the oldest. */
export const PUSH_DEVICES_PER_PERSON = 10;

/** An FCM registration token is a few hundred characters. */
export const PUSH_DEVICE_TOKEN_MAX_LENGTH = 4096;

/** The APNs gateway a token belongs to: a development build's is `development`, TestFlight and the store's aren't. */
export const apnsEnvironmentSchema = z.enum(['development', 'production']);

export type ApnsEnvironment = z.infer<typeof apnsEnvironmentSchema>;

export const pushDevicePlatformSchema = z.enum(['ios', 'android']);

export type PushDevicePlatform = z.infer<typeof pushDevicePlatformSchema>;

/** `PUT /api/push/devices`. */
export const pushDeviceSchema = z.discriminatedUnion('platform', [
  z.strictObject({
    platform: z.literal('ios'),
    // It becomes part of the request path to Apple, so hex alone.
    token: z.string().regex(/^[0-9a-fA-F]{64,200}$/),
    environment: apnsEnvironmentSchema,
  }),
  z.strictObject({
    platform: z.literal('android'),
    token: z
      .string()
      .max(PUSH_DEVICE_TOKEN_MAX_LENGTH)
      .regex(/^[\w:.-]{16,}$/),
  }),
]);

export type PushDeviceInput = z.infer<typeof pushDeviceSchema>;

/** `DELETE /api/push/devices`. */
export const pushDeviceTokenSchema = z.strictObject({ token: z.string().min(1).max(PUSH_DEVICE_TOKEN_MAX_LENGTH) });

export type PushDeviceToken = z.infer<typeof pushDeviceTokenSchema>;

/** `GET /api/push/devices/config`: the platforms this server can push to. */
export const pushDeviceConfigSchema = z.object({ ios: z.boolean(), android: z.boolean() });

export type PushDeviceConfig = z.infer<typeof pushDeviceConfigSchema>;

export const pushDeviceRegisteredSchema = z.object({ status: z.literal('registered') });
export const pushDeviceRemovedSchema = z.object({ status: z.literal('removed') });

export type PushDeviceRegistered = z.infer<typeof pushDeviceRegisteredSchema>;
export type PushDeviceRemoved = z.infer<typeof pushDeviceRemovedSchema>;
