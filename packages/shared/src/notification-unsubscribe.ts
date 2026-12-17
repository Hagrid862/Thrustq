import { z } from 'zod';

// One-click unsubscribe from the notification email digest (#445, P11). The link in every digest carries a signed token
// (made and checked by the API, `notification-digest/unsubscribe-token.ts`); it works without signing in and only turns
// email switches off. These are the parts the web page and the API share.

/** The page the link in the email body opens. The token is in the fragment, which browsers never send. */
export const NOTIFICATION_UNSUBSCRIBE_PAGE_PATH = '/unsubscribe';

/** The endpoint a mail provider POSTs to for `List-Unsubscribe=One-Click` (RFC 8058), and the page's button. */
export const NOTIFICATION_UNSUBSCRIBE_API_PATH = '/api/notifications/unsubscribe';

/**
 * `v1.<user id>.<workspace id or "all">.<type or "all">.<MAC>`: the shape of the token, which says nothing about whether
 * it is genuine. 43 characters is a SHA-256 MAC in base64url. A mistyped or cut token is a validation error; a genuine
 * shape with a wrong MAC is the same 404 as an unknown one.
 */
export const notificationUnsubscribeTokenSchema = z
  .string()
  .regex(
    /^v1\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|all)\.[a-z_]{1,32}\.[\w-]{43}$/,
    'Must be the token from the unsubscribe link',
  );

/**
 * `POST /api/notifications/unsubscribe`: the token is in the query (the URL of the `List-Unsubscribe` header, as RFC 8058
 * has it) or in this body (the web page). Other fields are ignored: a mail provider sends the form field
 * `List-Unsubscribe=One-Click`.
 */
export const notificationUnsubscribeBodySchema = z.looseObject({
  token: notificationUnsubscribeTokenSchema.optional(),
});
export type NotificationUnsubscribeBody = z.infer<typeof notificationUnsubscribeBodySchema>;

export const notificationUnsubscribeQuerySchema = z.looseObject({
  token: notificationUnsubscribeTokenSchema.optional(),
});
export type NotificationUnsubscribeQuery = z.infer<typeof notificationUnsubscribeQuerySchema>;

/** What was switched off: nothing changes when the person had it off already. */
export const notificationUnsubscribeResultSchema = z.strictObject({ status: z.literal('unsubscribed') });
export type NotificationUnsubscribeResult = z.infer<typeof notificationUnsubscribeResultSchema>;
