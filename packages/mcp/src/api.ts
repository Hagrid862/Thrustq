import { type ApiError, apiErrorSchema } from '@thrustq/shared';
import type { z } from 'zod';

/**
 * A failed call, already worded for the person or the agent that reads it. Nothing in `message` is the token: it is
 * written here from the status and the API's own error body, never from the request.
 */
export class ThrustqError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ThrustqError';
  }
}

export type ApiClientOptions = {
  baseUrl: string;
  token: string;
  /** For tests. */
  fetch?: typeof fetch;
  /** How long one request may take. */
  timeoutMs?: number;
};

export type Query = Record<string, string | number | undefined>;

export type ApiClient = {
  get<T>(path: string, schema: z.ZodType<T>, query?: Query): Promise<T>;
  send<T>(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    schema: z.ZodType<T>,
    options?: { body?: unknown; idempotencyKey?: string; query?: Query },
  ): Promise<T>;
};

const MAX_MESSAGE_LENGTH = 600;

function clip(text: string): string {
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text;
}

/** The error for a status that is not a success. `retryAfter` is the `Retry-After` header. */
export function failureFor(status: number, body: unknown, retryAfter: string | null): ThrustqError {
  const parsed = apiErrorSchema.safeParse(body);
  const error = parsed.success ? parsed.data : undefined;
  const failure = refusalFor(status, error, retryAfter);
  // An update of several fields that was refused or failed half way: say what is changed already.
  if (!error?.applied_fields?.length) return failure;
  const stopped = error.failed_field
    ? ` ${clip(error.failed_field)} ${status < 500 ? 'was refused' : 'failed'}, and the fields after it were not tried.`
    : '';
  return new ThrustqError(
    `${failure.message} Changed before this: ${clip(error.applied_fields.join(', '))}.${stopped}`,
    status,
  );
}

function refusalFor(status: number, error: ApiError | undefined, retryAfter: string | null): ThrustqError {
  const problems = (error?.issues ?? []).map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`);
  const said = clip([error?.message ?? '', ...problems].filter(Boolean).join('; '));
  const requestId = error ? ` (request ${error.requestId.slice(0, 64)})` : '';
  switch (status) {
    case 401:
      return new ThrustqError(
        'Thrustq rejected the API token: it is wrong, expired or revoked. Make a new token in Thrustq (workspace menu, API tokens) and set THRUSTQ_TOKEN to it.',
        status,
      );
    case 403:
      if (/only read/i.test(said)) {
        return new ThrustqError(
          'This API token can only read. To change issues, make a token with "Read and write" access in Thrustq and use it as THRUSTQ_TOKEN.',
          status,
        );
      }
      return new ThrustqError(`Thrustq refused this request: ${said || 'forbidden'}${requestId}`, status);
    case 404:
      return new ThrustqError(
        `Not found, or you may not see it${said ? `: ${said}` : ''}. Check the key or id with list_issues or search_issues.${requestId}`,
        status,
      );
    case 409: {
      const version = error?.current_version;
      const merge =
        version === undefined
          ? ''
          : ` The description is now at version ${version}: read the issue again with get_issue, merge your change into its text and send description_version ${version}.`;
      return new ThrustqError(`Thrustq said no: ${said || 'conflict'}.${merge}${requestId}`, status);
    }
    case 422:
      if (error?.code === 'idempotency_key_reused') {
        // A create names what the first call made: a retry with another text must not make it a second time unseen.
        const next = error.resource_id
          ? ` The first call with it made the item with id ${error.resource_id}. Look at it (get_issue for an issue, list_comments for a comment, list_labels for a label) before you do anything else: a new key makes a second one.`
          : ' Make a new key for this one.';
        return new ThrustqError(
          `Nothing was changed: this idempotency_key was already used for a different call.${next}${requestId}`,
          status,
        );
      }
      return new ThrustqError(`Thrustq did not accept this request: ${said || 'unprocessable'}${requestId}`, status);
    case 429: {
      const wait =
        retryAfter && /^\d{1,5}$/.test(retryAfter)
          ? ` Try again in ${retryAfter} seconds.`
          : ' Try again in a little while.';
      return new ThrustqError(
        `Thrustq is limiting requests: ${said || 'too many requests'}.${wait}${requestId}`,
        status,
      );
    }
    case 400:
      return new ThrustqError(`Thrustq did not accept this request: ${said || 'bad request'}${requestId}`, status);
    default:
      return new ThrustqError(
        status >= 500
          ? `Thrustq had a problem (HTTP ${status}). Try again in a moment.${requestId}`
          : `Thrustq answered an unexpected HTTP ${status}${said ? `: ${said}` : ''}${requestId}`,
        status,
      );
  }
}

/**
 * A small client of the Thrustq HTTP API. It sends `Authorization: Bearer` and nothing else about the token, follows
 * no redirect (a redirect to another host must never receive the header), and answers an error with a `ThrustqError`
 * that never holds the token or a stack.
 */
export function makeApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    query: Query | undefined,
    body: unknown,
    idempotencyKey: string | undefined,
  ): Promise<T> {
    const url = new URL(`${options.baseUrl}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${options.token}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    let response: Response;
    try {
      response = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // The reason of a failed fetch is not shown: it can name the address, never useful to the reader.
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new ThrustqError(
        timedOut
          ? `Thrustq did not answer within ${Math.round(timeoutMs / 1000)} seconds (${new URL(options.baseUrl).host}).`
          : `Cannot reach Thrustq at ${new URL(options.baseUrl).origin}. Check THRUSTQ_URL and the network.`,
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (response.status >= 300) {
      if (response.status < 400) {
        throw new ThrustqError(
          `Thrustq answered with a redirect (HTTP ${response.status}); check THRUSTQ_URL.`,
          response.status,
        );
      }
      throw failureFor(response.status, parsed, response.headers.get('retry-after'));
    }
    const result = schema.safeParse(parsed);
    if (!result.success) {
      throw new ThrustqError(
        'Thrustq answered in a shape this MCP server does not know. Update @thrustq/mcp to the version that matches your Thrustq.',
        response.status,
      );
    }
    return result.data;
  }

  return {
    get: (path, schema, query) => call('GET', path, schema, query, undefined, undefined),
    send: (method, path, schema, sendOptions = {}) =>
      call(method, path, schema, sendOptions.query, sendOptions.body, sendOptions.idempotencyKey),
  };
}
