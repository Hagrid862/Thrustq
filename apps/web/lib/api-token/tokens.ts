import {
  API_TOKEN_MAX_ACTIVE,
  API_TOKEN_MAX_EXPIRES_IN_DAYS,
  type ApiToken,
  type ApiTokenScope,
  type CreateApiTokenResult,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';
import { inWorkspace } from '../workspace/acting';

/**
 * The person's side of API tokens (#404): what the "API tokens" page asks the API, and the words it uses. Tokens are
 * plain endpoints, online only, and they are the person's own, not the workspace's. Plain TypeScript with no React.
 */

/** The expiry choices, 30 days preselected. There is no "never": the API takes 1 to 365 days. */
export const EXPIRY_CHOICES = [
  { value: '7', label: '7 days', days: 7 },
  { value: '30', label: '30 days', days: 30 },
  { value: '90', label: '90 days', days: 90 },
  { value: String(API_TOKEN_MAX_EXPIRES_IN_DAYS), label: '365 days', days: API_TOKEN_MAX_EXPIRES_IN_DAYS },
] as const;

export type ExpiryValue = (typeof EXPIRY_CHOICES)[number]['value'];

/** What each scope lets the token do, in the words of the page. */
export const SCOPE_CHOICES: readonly { value: ApiTokenScope; label: string; hint: string }[] = [
  { value: 'read', label: 'Read only', hint: 'Can read what you can read. It can’t change anything.' },
  { value: 'read_write', label: 'Read and write', hint: 'Can read and change what you can. It can’t manage tokens.' },
];

export const scopeLabel = (scope: ApiTokenScope): string => (scope === 'read' ? 'Read only' : 'Read and write');

/** Why a request got no usable answer. */
export type TokenTrouble =
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  /** The person already has the most active tokens (409). */
  | { kind: 'limit-reached' }
  | { kind: 'offline' }
  | { kind: 'failed' };

function troubleOf(error: unknown): TokenTrouble {
  if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
  if (error.code === 'rate_limited') return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
  if (error.code === 'conflict') return { kind: 'limit-reached' };
  if (error.code === 'network_error') return { kind: 'offline' };
  return { kind: 'failed' };
}

/** A sentence for a trouble. `what` completes "Couldn’t …". */
export function troubleText(trouble: TokenTrouble, what: string): string {
  switch (trouble.kind) {
    case 'rate-limited': {
      const seconds = trouble.retryAfterSeconds;
      const wait =
        seconds === undefined ? 'later' : seconds < 90 ? 'in a minute' : `in ${Math.ceil(seconds / 60)} minutes`;
      return `You made too many tokens. Try again ${wait}.`;
    }
    case 'limit-reached':
      return `You have ${API_TOKEN_MAX_ACTIVE} active tokens. Revoke one first.`;
    case 'offline':
      return NEEDS_CONNECTION_TEXT;
    case 'failed':
      return `Couldn’t ${what}. Try again.`;
  }
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; trouble: TokenTrouble };

async function attempt<T>(run: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, trouble: troubleOf(error) };
  }
}

/** `GET /api/tokens`. Never throws. */
export function listTokens(signal?: AbortSignal): Promise<Attempt<ApiToken[]>> {
  return attempt(async () => (await api('get', '/api/tokens', signal ? { signal } : {})).tokens);
}

/** `POST /api/tokens`: the secret is in the answer, once. Never throws. */
export function createToken(input: {
  name: string;
  scope: ApiTokenScope;
  expiresInDays: number;
}): Promise<Attempt<CreateApiTokenResult>> {
  return attempt(async () => api('post', '/api/tokens', { body: input, ...(await inWorkspace()) }));
}

/** `DELETE /api/tokens/{tokenId}`. Never throws. */
export function revokeToken(tokenId: string): Promise<Attempt<ApiToken>> {
  return attempt(() => api('delete', '/api/tokens/{tokenId}', { path: { tokenId } }));
}

const day = (date: Date, now: number) =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);

/** "Dec 19": a date in the viewer's own calendar, the year only when it isn't this one. */
export function dateText(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : day(date, now);
}

/** "Expired" for a token past its end, else the day it ends. */
export function expiresText(expiresAt: string, now = Date.now()): string {
  return isExpired({ expiresAt }, now) ? 'Expired' : dateText(expiresAt, now);
}

export const isExpired = (token: Pick<ApiToken, 'expiresAt'>, now = Date.now()): boolean =>
  new Date(token.expiresAt).getTime() <= now;

/** "Never", or how long ago: "Just now", "5 minutes ago", "3 hours ago", "2 days ago", and a date after a month. */
export function lastUsedText(lastUsedAt: string | null, now = Date.now()): string {
  if (lastUsedAt === null) return 'Never';
  const then = new Date(lastUsedAt).getTime();
  if (Number.isNaN(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'Just now';
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  if (seconds < 3600) return format.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86_400) return format.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 30 * 86_400) return format.format(-Math.floor(seconds / 86_400), 'day');
  return dateText(lastUsedAt, now);
}
