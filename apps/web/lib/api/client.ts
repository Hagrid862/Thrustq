import { redirectToSignIn } from '../auth/redirect';
import { ApiRequestError, errorFromResponse } from './error';
import type { paths } from './generated/schema';

export type ApiMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** The paths of the contract that have this method. Only `/api/*`: the web app's own origin forwards it (ADR 0003). */
export type ApiPath<M extends ApiMethod> = {
  [P in keyof paths]: paths[P] extends Record<M, object> ? P : never;
}[keyof paths] &
  `/api/${string}`;

type Operation<M extends ApiMethod, P extends ApiPath<M>> = paths[P] extends Record<M, infer O> ? O : never;

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : never;

type PathOption<O> = O extends { parameters: { path: infer T } } ? { path: T } : { path?: never };

type QueryOption<O> = O extends { parameters: { query?: infer T } }
  ? [Exclude<T, undefined>] extends [never]
    ? { query?: never }
    : // Left out when every parameter is optional, as `workspace_id` alone is (#716).
      Record<never, never> extends Exclude<T, undefined>
      ? { query?: Exclude<T, undefined> }
      : { query: T }
  : { query?: never };

type BodyOption<O> = O extends { requestBody?: infer T }
  ? [Json<NonNullable<T>>] extends [never]
    ? { body?: never }
    : undefined extends T
      ? { body?: Json<NonNullable<T>> }
      : { body: Json<NonNullable<T>> }
  : { body?: never };

export type ApiOptions<M extends ApiMethod, P extends ApiPath<M>> = PathOption<Operation<M, P>> &
  QueryOption<Operation<M, P>> &
  BodyOption<Operation<M, P>> & {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    /** Sent as it is, with its own type, instead of a JSON `body`: for a route that takes a file (a picture, #700). */
    file?: Blob;
    /** Reads a successful answer itself, or returns `undefined` to have it read as JSON. */
    readBody?: ReadBody;
  };

/** For an answer that isn't one JSON value, such as a pull sent a line at a time. */
export type ReadBody = (response: Response) => Promise<unknown> | undefined;

type SuccessStatus = 200 | 201 | 202 | 204;

/** The body of the success response, `undefined` for one without a body. */
export type ApiData<M extends ApiMethod, P extends ApiPath<M>> =
  Operation<M, P> extends { responses: infer R }
    ? {
        [S in keyof R & SuccessStatus]: R[S] extends { content: { 'application/json': infer B } } ? B : undefined;
      }[keyof R & SuccessStatus]
    : never;

/** Options may be left out only when the operation needs no path, query or body. */
type OptionsArgument<M extends ApiMethod, P extends ApiPath<M>> =
  Record<never, never> extends ApiOptions<M, P> ? [options?: ApiOptions<M, P>] : [options: ApiOptions<M, P>];

type RawOptions = {
  path?: Record<string, string | number>;
  query?: Record<string, unknown>;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  file?: Blob;
  readBody?: ReadBody;
};

function buildUrl(template: string, { path = {}, query = {} }: RawOptions): string {
  const url = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = String(path[name] ?? '');
    // Encoding keeps a `/` inside one segment, but `.` and `..` would still move to another route.
    if (value === '' || value === '.' || value === '..') throw new Error(`Invalid path parameter "${name}"`);
    return encodeURIComponent(value);
  });
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) search.append(name, String(item));
    }
  }
  return search.size > 0 ? `${url}?${search}` : url;
}

/** `undefined` when the text isn't JSON: no JSON text parses to that. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type ClientConfig = {
  /** For tests. */
  fetch?: typeof fetch;
  /** Called on every 401. `redirectToSignIn` itself acts only once. */
  onUnauthorized?: () => void;
};

/** The one wrapper around `fetch`. App code uses `api`; this exists so tests can pass their own `fetch`. */
export function createApiClient({
  fetch: send = (input, init) => fetch(input, init),
  onUnauthorized = redirectToSignIn,
}: ClientConfig = {}) {
  return async function request<M extends ApiMethod, P extends ApiPath<M>>(
    method: M,
    path: P,
    ...[options]: OptionsArgument<M, P>
  ): Promise<ApiData<M, P>> {
    const raw: RawOptions = (options ?? {}) as RawOptions;
    const { body, file, signal } = raw;
    const url = buildUrl(path, raw);

    // No response, or one cut off halfway. A caller that gave up gets its own abort, not an API failure.
    const unreachable = (cause: unknown, status = 0) => {
      if (signal?.aborted) return cause;
      return new ApiRequestError('The server could not be reached', { code: 'network_error', status, cause });
    };

    const response = await send(url, {
      method: method.toUpperCase(),
      // The session is an HttpOnly cookie of this origin (ADR 0003).
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(file ? { 'content-type': file.type } : {}),
        ...raw.headers,
      },
      body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
    }).catch((cause: unknown) => {
      throw unreachable(cause);
    });

    // Before reading the body: the status is enough.
    if (response.status === 401) onUnauthorized();

    const read = response.ok ? raw.readBody?.(response) : undefined;
    if (read) {
      // Cut off halfway, or not what was promised: the same to a caller, which asks again. It keeps the status of the
      // success, as below.
      return (await read.catch((cause: unknown) => {
        throw unreachable(cause, response.status);
      })) as ApiData<M, P>;
    }

    const text = await response.text().catch((cause: unknown) => {
      // A success cut off halfway keeps its status, so a caller can tell it from no answer at all.
      throw unreachable(cause, response.ok ? response.status : 0);
    });
    // 204, or any success without a body.
    if (response.ok && text === '') return undefined as ApiData<M, P>;

    const data = parseJson(text);
    if (!response.ok || data === undefined) throw errorFromResponse(response, data);
    return data as ApiData<M, P>;
  };
}

/**
 * Calls the API on this origin, typed from its contract. For the browser: it sends the session cookie,
 * throws `ApiRequestError`, and sends the person to sign-in on a 401.
 *
 * @example await api('get', '/api/examples/{id}', { path: { id } })
 */
export const api = createApiClient();
