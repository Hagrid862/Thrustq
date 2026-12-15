import { type NotificationType, notificationTypeSchema, notificationUnsubscribeTokenSchema } from '@thrustq/shared';
import { createApiClient } from '../api/client';
import { ApiRequestError } from '../api/error';
import { formatWait } from '../auth/sign-in-request';

/**
 * Its own client: the page is public, so a 401 is never an answer here, and nothing should send the person to sign-in
 * with the page as `returnTo` (the token must not travel in a query string).
 */
const quietApi = createApiClient({ onUnauthorized: () => {} });

type Send = typeof quietApi;

/** The token of an unsubscribe link from its fragment (`#token=…`), or `undefined` when the fragment holds none. */
export function unsubscribeTokenFromHash(hash: string): string | undefined {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
  return notificationUnsubscribeTokenSchema.safeParse(value).success ? value : undefined;
}

/**
 * What a link would turn off, for the words on the page only: the type is in the token in plain text, but the API
 * decides what happens, and checks the token's signature. `all` is every type.
 */
export function unsubscribeScopeOfToken(token: string): NotificationType | 'all' {
  const type = token.split('.')[3];
  return notificationTypeSchema.safeParse(type).data ?? 'all';
}

export type UnsubscribeOutcome =
  | { kind: 'done' }
  /** The token is not one the API signed (404), or not a token at all (400). */
  | { kind: 'unknown-link' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  | { kind: 'offline' }
  | { kind: 'failed' };

/** `POST /api/notifications/unsubscribe` with the token in the body. Never throws. */
export async function unsubscribe(token: string, send: Send = quietApi): Promise<UnsubscribeOutcome> {
  try {
    // The token goes in the body, never in the URL: the contract also lists it as a query parameter (the header's URL).
    await send('post', '/api/notifications/unsubscribe', { query: {}, body: { token } });
    return { kind: 'done' };
  } catch (error) {
    if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
    switch (error.code) {
      case 'not_found':
      case 'validation_failed':
      case 'bad_request':
        return { kind: 'unknown-link' };
      case 'rate_limited':
        return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
      case 'network_error':
        return { kind: 'offline' };
      default:
        return { kind: 'failed' };
    }
  }
}

/** The message for an outcome that keeps the person on the page, or `undefined` for the others. */
export function unsubscribeMessage(outcome: UnsubscribeOutcome): string | undefined {
  switch (outcome.kind) {
    case 'rate-limited':
      return outcome.retryAfterSeconds === undefined
        ? 'Too many tries. Wait a few minutes and try again.'
        : `Too many tries. Try again in ${formatWait(outcome.retryAfterSeconds)}.`;
    case 'offline':
      return "Can't reach Thrustq. Check your connection and try again.";
    case 'failed':
      return 'Something went wrong. Try again.';
    default:
      return undefined;
  }
}
