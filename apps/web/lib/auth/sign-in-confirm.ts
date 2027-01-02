import { signInCodeSchema, signInTokenSchema } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { clearIdentityHints, markSignIn, whileSigningIn } from '../sync/identity-hint';
import { safeReturnTo } from './return-to';
import { formatWait } from './sign-in-request';
import { clearSignOutPending } from './sign-out-state';

/**
 * Every answer `POST /api/auth/sign-in/confirm` can give, as the screens show it. The API never says more than "that
 * code doesn't match" or "expired" (an unknown address is `expired` too), and neither do the screens.
 */
export type SignInConfirmOutcome =
  /** Signed in: the session cookie is set. `to` is the API's `redirectPath`, already `safeReturnTo`. */
  | { kind: 'signed-in'; to: string }
  /** The code doesn't match; the same email still works. */
  | { kind: 'wrong-code' }
  /** The link or code expired, was used, or was voided (a newer email, too many wrong codes). */
  | { kind: 'expired' }
  /** A link, in a browser signed in to another account: nothing was used up, and switching needs the person's yes. */
  | { kind: 'other-account'; email: string; signedInAs: string }
  /** The email was valid, but the address may not sign in (any more). Nobody is signed in. */
  | { kind: 'invite-only' }
  /** Not a 6-digit code, by our check or the API's (400). `empty` when nothing was typed. */
  | { kind: 'invalid-code'; empty: boolean }
  /** Not a token the API could have sent: a link cut off or edited, or opened without its `#token=` part. */
  | { kind: 'invalid-link' }
  /** 429: too many confirmations from this IP. */
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  /** No answer: offline, or the connection dropped. */
  | { kind: 'offline' }
  /** Anything else (a server error, a proxy page). */
  | { kind: 'failed' };

type Send = typeof api;

/** The code as the API takes it (spaces dropped, as `signInCodeSchema` does), or `undefined` when it isn't one. */
export function parseCode(value: string): string | undefined {
  const result = signInCodeSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

/** The token of a magic link from its fragment (`#token=…`), or `undefined` when the fragment holds none. */
export function tokenFromHash(hash: string): string | undefined {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
  return signInTokenSchema.safeParse(value).success ? value : undefined;
}

type ConfirmBody = { token: string; switchAccount?: boolean } | { email: string; code: string };

function confirm(body: ConfirmBody, send: Send, invalid: SignInConfirmOutcome): Promise<SignInConfirmOutcome> {
  return whileSigningIn(() => sendConfirm(body, send, invalid));
}

async function sendConfirm(
  body: ConfirmBody,
  send: Send,
  invalid: SignInConfirmOutcome,
): Promise<SignInConfirmOutcome> {
  try {
    const result = await send('post', '/api/auth/sign-in/confirm', { body });
    switch (result.status) {
      case 'signed_in':
        // A new session replaced the cookie: an earlier sign-out's retry must not revoke this one.
        clearSignOutPending();
        // Who is signed in now isn't known here yet: no copy opens for the person remembered before.
        clearIdentityHints();
        // Nor does an answer asked for before this one delete anything, in any tab.
        markSignIn();
        // The API checked the path too; this is the same check as `returnTo`, so nothing else decides where to go.
        return { kind: 'signed-in', to: safeReturnTo(result.redirectPath) };
      case 'wrong_code':
        return { kind: 'wrong-code' };
      case 'invite_only':
        return { kind: 'invite-only' };
      case 'other_account':
        return { kind: 'other-account', email: result.email, signedInAs: result.signedInAs };
      default:
        return { kind: 'expired' };
    }
  } catch (error) {
    return errorOutcome(error, invalid);
  }
}

/** A request that failed, as the screens show it. `invalid` is what a refused body means for this one. */
function errorOutcome(error: unknown, invalid: SignInConfirmOutcome): SignInConfirmOutcome {
  if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
  switch (error.code) {
    case 'validation_failed':
      return invalid;
    case 'rate_limited':
      return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
    case 'network_error':
      return { kind: 'offline' };
    default:
      return { kind: 'failed' };
  }
}

/**
 * Signs in with the code from the email and the address it went to (the "Check your email" step). The code is checked
 * first, so a typo never costs one of the five tries. Never throws.
 */
export function confirmWithCode(email: string, input: string, send: Send = api): Promise<SignInConfirmOutcome> {
  const code = parseCode(input);
  if (code === undefined) return Promise.resolve({ kind: 'invalid-code', empty: input.trim() === '' });
  return confirm({ email, code }, send, { kind: 'invalid-code', empty: false });
}

/**
 * Signs in with the token of a magic link: the button of `/sign-in/confirm`, never on load. `switchAccount` only when
 * the person was told which account they leave. Never throws.
 */
export function confirmWithToken(
  token: string,
  switchAccount = false,
  send: Send = api,
): Promise<SignInConfirmOutcome> {
  return confirm(switchAccount ? { token, switchAccount } : { token }, send, { kind: 'invalid-link' });
}

/** What `/sign-in/confirm` learns about its link before it offers the button. */
export type SignInLinkOutcome =
  /** `email` is who the link signs in; `signedInAs` another account this browser is signed in to, or null. */
  | { kind: 'valid'; email: string; signedInAs: string | null }
  | { kind: 'expired' }
  | { kind: 'invalid-link' }
  /** It couldn't be asked: `message` says why. */
  | { kind: 'unknown'; message: string };

/** Asks whose the link is (`POST /api/auth/sign-in/link`). It uses nothing up. Never throws. */
export async function describeLink(token: string, send: Send = api): Promise<SignInLinkOutcome> {
  try {
    const result = await send('post', '/api/auth/sign-in/link', { body: { token } });
    return result.status === 'valid'
      ? { kind: 'valid', email: result.email, signedInAs: result.signedInAs }
      : { kind: 'expired' };
  } catch (error) {
    const outcome = errorOutcome(error, { kind: 'invalid-link' });
    if (outcome.kind === 'invalid-link') return outcome;
    return { kind: 'unknown', message: signInConfirmMessage(outcome) ?? 'Something went wrong. Try again.' };
  }
}

/** The message for an outcome that keeps the person on the same step, or `undefined` for the others. */
export function signInConfirmMessage(outcome: SignInConfirmOutcome): string | undefined {
  switch (outcome.kind) {
    case 'wrong-code':
      return "That code doesn't match. Check the email or send a new one.";
    case 'expired':
      return 'This code has expired, send a new one.';
    case 'invalid-code':
      return outcome.empty ? 'Enter the 6-digit code from the email.' : 'Enter the 6 digits from the email.';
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
