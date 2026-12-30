import { request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { checkDestination, type GuardOptions, type Resolver, UnsafeDestinationError } from './ssrf-guard.js';

// One HTTP request of a delivery (#443, P13). The rules of the guide, in the order the code applies them:
// the host is resolved and every address checked (`ssrf-guard.ts`); the request is made to a checked address, not to
// the name, so there is no second resolution to rebind; a redirect is not followed (Node's `http` never follows one,
// and a 3xx is a failed attempt); the answer is read for at most `MAX_RESPONSE_BYTES` and thrown away; the whole
// attempt, DNS included, has `TIMEOUT_MS`. Nothing here logs, and the result holds a fixed reason, never a message from
// Node (it can name a host or an address) and never a byte of the answer.

export const TIMEOUT_MS = 10_000;
/** The answer is not used, so only this much of it is read, to let a receiver finish writing it. */
export const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;

/** Why an attempt failed, as stored in `webhook_delivery.error`. Fixed strings. */
export type SendFailure =
  | `blocked:${UnsafeDestinationError['code']}`
  | 'timeout'
  | 'connection_refused'
  | 'connection_reset'
  | 'unreachable'
  | 'tls_error'
  | 'invalid_response'
  | 'connection_failed'
  | `http_${number}`;

export interface SendResult {
  /** The status of the answer, or null when there was none. */
  readonly statusCode: number | null;
  /** Null when the attempt is delivered (a `2xx`). */
  readonly error: SendFailure | null;
  readonly durationMs: number;
  /** The `Retry-After` of a `429`, in seconds from now. Absent for any other answer, or without a usable header. */
  readonly retryAfterSeconds?: number;
}

export interface SendRequest {
  readonly url: string;
  /** The exact body: it is what was signed. */
  readonly body: string | Buffer;
  /** Headers of the request: the signature, the event and the delivery. */
  readonly headers: Readonly<Record<string, string>>;
  /** Web push (#704) sends through here too, with bytes and names of its own. */
  readonly contentType?: string;
  readonly userAgent?: string;
}

export interface SenderOptions extends GuardOptions {
  readonly resolve: Resolver;
  /** `http.request` and `https.request`, for the tests that look at the options of the request. */
  readonly requestFor?: (secure: boolean) => typeof httpRequest;
  readonly timeoutMs?: number;
}

const defaultRequestFor = (secure: boolean): typeof httpRequest => (secure ? httpsRequest : httpRequest);

/** Errors that mean "this address did not take the connection": the next address of the name is tried. */
const CONNECT_ERRORS = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL']);

/** The code of a Node error, as the fixed reason it is stored as. */
export function failureOf(error: unknown): SendFailure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (code === 'ECONNREFUSED') return 'connection_refused';
  if (code === 'ECONNRESET' || code === 'EPIPE') return 'connection_reset';
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EADDRNOTAVAIL') return 'unreachable';
  if (code === 'ETIMEDOUT' || code === 'ABORT_ERR' || code === 'ERR_ABORTED') return 'timeout';
  if (
    code.startsWith('ERR_TLS') ||
    code.startsWith('ERR_SSL') ||
    code.startsWith('CERT_') ||
    code.includes('CERT') ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'ERR_OSSL_EVP_UNSUPPORTED'
  ) {
    return 'tls_error';
  }
  if (code.startsWith('HPE_') || code === 'ERR_HTTP_INVALID_HEADER_VALUE') return 'invalid_response';
  return 'connection_failed';
}

/** A `Retry-After` header in seconds from `now`: a number of seconds, or an HTTP date. */
export function retryAfterSeconds(header: string | undefined, now = Date.now()): number | undefined {
  const value = header?.trim() ?? '';
  if (/^\d+$/.test(value)) return Number(value);
  // An HTTP date starts with the name of a day; `Date.parse` alone would read `1.5` or `-1` as a date.
  const at = /^[A-Za-z]{3}/.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * Makes the request once: `POST` of `request.body`. Resolves with the outcome, never rejects. A `2xx` is delivered;
 * anything else is a failure with its reason (a 3xx is a failure: nothing is followed).
 */
export async function send(request: SendRequest, options: SenderOptions): Promise<SendResult> {
  const started = performance.now();
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const finish = (statusCode: number | null, error: SendFailure | null, retryAfter?: number): SendResult => ({
    statusCode,
    error,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
    ...(retryAfter !== undefined && { retryAfterSeconds: retryAfter }),
  });

  let destination: Awaited<ReturnType<typeof checkDestination>>;
  try {
    destination = await checkDestination(request.url, options.resolve, options, signal);
  } catch (error) {
    if (error instanceof UnsafeDestinationError) return finish(null, `blocked:${error.code}`);
    return finish(null, signal.aborted ? 'timeout' : 'connection_failed');
  }

  // Every address was checked; try them in order until one takes the connection. The name is not resolved again.
  let last: SendResult = finish(null, 'connection_failed');
  for (const address of destination.addresses) {
    const outcome = await attempt(request, destination, address, options, signal);
    if (!outcome.connectFailed) return finish(outcome.statusCode, outcome.error, outcome.retryAfterSeconds);
    last = finish(null, outcome.error);
    if (signal.aborted) break;
  }
  return last;
}

interface Outcome {
  readonly statusCode: number | null;
  readonly error: SendFailure | null;
  /** The address did not take the connection: another address of the name may. */
  readonly connectFailed: boolean;
  readonly retryAfterSeconds?: number;
}

function attempt(
  request: SendRequest,
  destination: Awaited<ReturnType<typeof checkDestination>>,
  address: string,
  options: SenderOptions,
  signal: AbortSignal,
): Promise<Outcome> {
  const { url, hostname } = destination;
  const secure = url.protocol === 'https:';
  const makeRequest = (options.requestFor ?? defaultRequestFor)(secure);
  return new Promise<Outcome>((resolve) => {
    let settled = false;
    /** The answer's status once its headers are in: a body that stalls afterwards does not undo it. */
    let answered: Outcome | null = null;
    const settle = (outcome: Outcome) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const requestOptions: RequestOptions & { servername?: string } = {
      method: 'POST',
      // The checked address, not the name: nothing resolves it again. `Host` and the TLS name stay the name's.
      host: address,
      port: url.port ? Number(url.port) : secure ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      headers: {
        ...request.headers,
        Host: url.host,
        'Content-Type': request.contentType ?? 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(request.body)),
        'User-Agent': request.userAgent ?? 'Thrustq-Webhooks/1',
        Connection: 'close',
      },
      // A fresh connection every time, never one from a pool that was opened to another address.
      agent: false,
      maxHeaderSize: MAX_HEADER_BYTES,
      ...(secure && !isIP(hostname) ? { servername: hostname } : {}),
    };
    const outgoing = makeRequest(requestOptions, (response) => {
      const status = response.statusCode ?? 0;
      let read = 0;
      answered = {
        statusCode: status >= 100 && status <= 599 ? status : null,
        error: status >= 200 && status < 300 ? null : `http_${status}`,
        connectFailed: false,
        ...(status === 429 && { retryAfterSeconds: retryAfterSeconds(response.headers['retry-after']) }),
      };
      const done = () => {
        response.destroy();
        outgoing.destroy();
        settle(answered as Outcome);
      };
      // Read, count and drop: past the cap the connection is closed. The body is never kept, parsed or logged.
      response.on('data', (chunk: Buffer) => {
        read += chunk.length;
        if (read > MAX_RESPONSE_BYTES) done();
      });
      response.on('end', done);
      response.on('error', done);
      response.on('close', done);
    });
    outgoing.on('error', (error) => {
      if (answered) return settle(answered);
      const failure = signal.aborted ? 'timeout' : failureOf(error);
      const code = typeof error === 'object' && 'code' in error ? String(error.code) : '';
      settle({ statusCode: null, error: failure, connectFailed: CONNECT_ERRORS.has(code) });
    });
    const onAbort = () => {
      outgoing.destroy();
      settle(answered ?? { statusCode: null, error: 'timeout', connectFailed: false });
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    outgoing.end(request.body);
  });
}
