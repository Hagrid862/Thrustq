import { emailSchema, redirectPathSchema } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { defaultReturnTo } from './return-to';

/**
 * Every answer `POST /api/auth/sign-in` can give, as the screen shows it. None says more than the API does: the API
 * names no reason an address may or may not sign in (D17), so neither does the screen.
 */
export type SignInRequestOutcome =
  /** The email with the link and the code is on its way: "Check your email" (#174). */
  | { kind: 'sent'; email: string }
  /** The address may not sign in yet; no email was sent. */
  | { kind: 'invite-only'; email: string }
  /** Not an email address, by our check or the API's. */
  | { kind: 'invalid-email'; empty: boolean }
  /** 429. `retryAfterSeconds` is the API's `Retry-After`, when it sent one. */
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  /** 503: the email was not accepted for delivery. Asking again is right. */
  | { kind: 'not-sent' }
  /** No answer: offline, or the connection dropped. */
  | { kind: 'offline' }
  /** Anything else (a server error, a proxy page). */
  | { kind: 'failed' };

/**
 * The address as the API will store it (trimmed, lowercased), or `undefined` when it isn't one. The same schema as the
 * API's, so the form never sends what the API would refuse. Run on submit only: the address isn't checked while typing.
 */
export function parseEmail(value: string): string | undefined {
  const result = emailSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

type Send = typeof api;

/**
 * Asks for the sign-in email through the typed client, so the request comes from this origin and passes the API's
 * `Origin` check. `returnTo` (already `safeReturnTo`) travels with the request, so the magic link, opened anywhere,
 * leads back to it. `invitationToken` (F3) is the token of the invitation link the person opened: it lets that link's
 * invitation sign in an address that is not otherwise allowed. Never throws.
 */
export async function requestSignIn(
  input: string,
  returnTo: string,
  send: Send = api,
  invitationToken?: string,
): Promise<SignInRequestOutcome> {
  const email = parseEmail(input);
  if (email === undefined) return { kind: 'invalid-email', empty: input.trim() === '' };
  // `safeReturnTo` and the API's schema agree, but only a path the schema takes is sent: never a 400 for it.
  const redirectPath =
    returnTo !== defaultReturnTo && redirectPathSchema.safeParse(returnTo).success ? returnTo : undefined;
  try {
    const { status } = await send('post', '/api/auth/sign-in', { body: { email, redirectPath, invitationToken } });
    return status === 'invite_only' ? { kind: 'invite-only', email } : { kind: 'sent', email };
  } catch (error) {
    if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
    switch (error.code) {
      case 'validation_failed':
        return { kind: 'invalid-email', empty: false };
      case 'rate_limited':
        return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
      case 'service_unavailable':
        return { kind: 'not-sent' };
      case 'network_error':
        return { kind: 'offline' };
      default:
        return { kind: 'failed' };
    }
  }
}

/** "1 minute", "5 minutes", "2 hours": how long to wait, rounded up, as the screen writes it. */
export function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** The message under the field (`invalid-email`) or under the button (the rest). */
export function signInErrorMessage(outcome: SignInRequestOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-email':
      return outcome.empty ? 'Enter your email address.' : 'Enter a valid email address, like name@example.com.';
    case 'rate-limited':
      return outcome.retryAfterSeconds === undefined
        ? 'Too many sign-in requests. Wait a few minutes and try again.'
        : `Too many sign-in requests. Try again in ${formatWait(outcome.retryAfterSeconds)}.`;
    case 'not-sent':
      return "The email couldn't be sent. Try again.";
    case 'offline':
      return "Can't reach Thrustq. Check your connection and try again.";
    case 'failed':
      return 'Something went wrong. Try again.';
    default:
      return undefined;
  }
}
