import { setTimeout as delay } from 'node:timers/promises';
import { SourceError } from './source.js';

// One request to a source: retried after a network error or a `5xx`, and after a rate limit that ends soon enough.
// The token is in the headers the caller gives, and no error made here holds a header, a body or an address.

export type Fetch = typeof fetch;

export const IMPORT_FETCH = Symbol('IMPORT_FETCH');

export interface HttpOptions {
  readonly fetch: Fetch;
  /** The longest wait for a rate limit. 0 while a person waits for the answer. */
  readonly maxWaitMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Tries of one request, the first included. Fewer while a person waits. */
  readonly attempts?: number;
  readonly signal?: AbortSignal;
}

const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 30_000;

/** `Retry-After` in seconds, else the moment a limit resets (GitHub in seconds, Linear in milliseconds). */
function rateLimitWait(response: Response): number | null {
  const after = Number(response.headers.get('retry-after'));
  if (Number.isFinite(after) && after > 0) return after * 1000;
  const github = Number(response.headers.get('x-ratelimit-reset'));
  if (response.headers.get('x-ratelimit-remaining') === '0' && github > 0) {
    return Math.max(github * 1000 - Date.now(), 1000);
  }
  const linear = Number(response.headers.get('x-ratelimit-requests-reset'));
  if (Number.isFinite(linear) && linear > 0) return Math.max(linear - Date.now(), 1000);
  return null;
}

/**
 * The response and its parsed body. `limited` says whether a body that is not a `429` is still a rate limit
 * (Linear answers `400` with `RATELIMITED`).
 */
export async function send(
  url: string,
  init: RequestInit,
  {
    fetch: doFetch,
    maxWaitMs,
    signal,
    // A job that is stopped does not sit out a rate limit first.
    sleep = (ms) => delay(ms, undefined, { signal }),
    attempts = MAX_ATTEMPTS,
  }: HttpOptions,
  limited: (body: unknown) => boolean = () => false,
): Promise<{ response: Response; body: unknown }> {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    let response: Response;
    let raw: string;
    try {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      response = await doFetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      raw = await response.text();
    } catch {
      signal?.throwIfAborted();
      if (attempt >= attempts) throw new SourceError('source_unavailable');
      await sleep(1000 * attempt);
      continue;
    }
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      // A proxy's page: the status says enough.
    }
    const rateLimited =
      response.status === 429 ||
      limited(body) ||
      (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));
    if (rateLimited) {
      const ms = rateLimitWait(response) ?? 60_000;
      if (ms > maxWaitMs || attempt >= attempts) throw new SourceError('rate_limited');
      await sleep(ms + 250);
      continue;
    }
    if (response.status >= 500) {
      if (attempt >= attempts) throw new SourceError('source_unavailable');
      await sleep(1000 * attempt);
      continue;
    }
    return { response, body };
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
export const orNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
export const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];
