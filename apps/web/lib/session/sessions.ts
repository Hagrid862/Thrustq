import type { UserSession } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';

/**
 * The person's side of their sessions (#700): what the "Sessions" page asks the API, and the words it uses. Plain
 * endpoints, online only. Plain TypeScript with no React.
 */

/** `signed-out`: the API answered `401`, so this session is over already. */
export type SessionTrouble = 'offline' | 'rate-limited' | 'signed-out' | 'failed';

export type Answer<T> = { ok: true; value: T } | { ok: false; trouble: SessionTrouble };

async function attempt<T>(run: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const code = error instanceof ApiRequestError ? error.code : undefined;
    const trouble =
      code === 'network_error'
        ? 'offline'
        : code === 'rate_limited'
          ? 'rate-limited'
          : code === 'unauthorized'
            ? 'signed-out'
            : 'failed';
    return { ok: false, trouble };
  }
}

/** A sentence for a trouble. `what` completes "Couldn’t …". */
export function sessionTroubleText(trouble: SessionTrouble, what: string): string {
  if (trouble === 'offline') return NEEDS_CONNECTION_TEXT;
  if (trouble === 'rate-limited') return `Too many requests. Couldn’t ${what}: try again in a minute.`;
  return `Couldn’t ${what}. Try again.`;
}

/** `GET /api/auth/sessions`. Never throws. */
export function listSessions(signal?: AbortSignal): Promise<Answer<UserSession[]>> {
  return attempt(async () => (await api('get', '/api/auth/sessions', signal ? { signal } : {})).sessions);
}

/** `DELETE /api/auth/sessions/{sessionId}`. Never throws. */
export function endSessionById(sessionId: string): Promise<Answer<unknown>> {
  return attempt(() => api('delete', '/api/auth/sessions/{sessionId}', { path: { sessionId } }));
}

/** `DELETE /api/auth/sessions`: every session of the person, this one too. Never throws. */
export function endAllSessions(): Promise<Answer<unknown>> {
  return attempt(() => api('delete', '/api/auth/sessions'));
}

// Checked in order: Edge and Opera also say "Chrome", and Chrome also says "Safari".
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

// An iPhone also says "like Mac OS X", and Android also says "Linux".
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** The longest `User-Agent` shown as it is, for a client that is no browser this knows. */
const RAW_LENGTH = 60;

/** What kind of device a `User-Agent` names, for its icon: `other` for what is no browser this knows. */
export function deviceKind(userAgent: string | null): 'phone' | 'tablet' | 'computer' | 'other' {
  if (!userAgent) return 'other';
  if (/iPad|Android(?!.*Mobile)/.test(userAgent)) return 'tablet';
  if (/iPhone|Android/.test(userAgent)) return 'phone';
  return SYSTEMS.some(([pattern]) => pattern.test(userAgent)) ? 'computer' : 'other';
}

/** "Chrome on macOS" from a `User-Agent`. What isn't recognised is shown as the client sent it, cut short. */
export function deviceName(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  if (browser ?? system) return (browser ?? system) as string;
  return userAgent.length > RAW_LENGTH ? `${userAgent.slice(0, RAW_LENGTH)}…` : userAgent;
}
