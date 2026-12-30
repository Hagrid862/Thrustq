import { queryString } from '../lib/query-string';

/** A request the instance refused, or one that never got an answer (`status` 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The problems of a `validation_failed`. */
    readonly issues: readonly { path: readonly (string | number)[]; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | undefined | null>;
  body?: unknown;
  /** An API token. Without one the request uses the cookie jar, which only the sign-in by email does. */
  token?: string;
  cookies?: boolean;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

const TIMEOUT_MS = 20_000;

/** The message of a `validation_failed` says which field; the general one does not. */
const messageOf = (body: { message?: unknown; issues?: unknown }, status: number): string => {
  const issues = Array.isArray(body.issues) ? (body.issues as { message?: string }[]) : [];
  if (issues[0]?.message) return issues[0].message;
  return typeof body.message === 'string' ? body.message : `The server answered ${status}`;
};

/** One request to `<baseUrl>/api<path>`. Answers the JSON body, or throws `ApiError`. */
export async function apiRequest<T>(baseUrl: string, path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', query = {}, body, token, cookies = false, idempotencyKey, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${baseUrl}/api${path}${queryString(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // With a token no cookie is sent or kept.
      credentials: cookies ? 'include' : 'omit',
      signal: controller.signal,
    });
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, 'network', 'Could not reach your Thrustq instance. Check the address and your connection.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // A login page of a proxy, or a server that is not Thrustq.
    throw new ApiError(response.status, 'not_thrustq', 'That address does not answer like a Thrustq instance.');
  }
  if (!response.ok) {
    const error = (json ?? {}) as { code?: unknown; message?: unknown; issues?: unknown };
    throw new ApiError(
      response.status,
      typeof error.code === 'string' ? error.code : 'error',
      messageOf(error, response.status),
      Array.isArray(error.issues) ? (error.issues as ApiError['issues']) : [],
    );
  }
  return json as T;
}
