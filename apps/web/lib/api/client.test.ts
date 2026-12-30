import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createApiClient } from './client';
import { ApiRequestError } from './error';

const id = '01939000-0000-7000-8000-0000000000d1';
const example = { id, title: 'Fix sign-in', status: 'todo' } as const;

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function client(...responses: (Response | Error)[]) {
  const send = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (!(next instanceof Response)) throw next;
    return next;
  });
  const onUnauthorized = vi.fn();
  return { api: createApiClient({ fetch: send, onUnauthorized }), send, onUnauthorized };
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.unreachable('the call should fail'),
    (error: unknown) => error as ApiRequestError,
  );

describe('api client', () => {
  it('calls a same-origin path with the session cookie and returns the body', async () => {
    const { api, send } = client(json(example));
    const result = await api('get', '/api/examples/{id}', { path: { id } });
    expect(result).toEqual(example);
    expectTypeOf(result.status).toEqualTypeOf<
      'triage' | 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'canceled' | 'duplicate'
    >();
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe(`/api/examples/${id}`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'same-origin', body: undefined });
    expect(init?.headers).toEqual({ accept: 'application/json' });
  });

  it('sends a JSON body', async () => {
    const { api, send } = client(json(example, 201));
    await api('post', '/api/examples', { body: { title: example.title, status: example.status } });
    const [, init] = send.mock.calls[0] ?? [];
    expect(init).toMatchObject({ method: 'POST', body: '{"title":"Fix sign-in","status":"todo"}' });
    expect(init?.headers).toMatchObject({ 'content-type': 'application/json' });
  });

  it('keeps a path parameter inside its segment', async () => {
    const { api, send } = client(json(example));
    await api('get', '/api/examples/{id}', { path: { id: '../health?x=1' } });
    expect(send.mock.calls[0]?.[0]).toBe('/api/examples/..%2Fhealth%3Fx%3D1');
  });

  it.each(['', '.', '..'])('refuses the path parameter %j', async (value) => {
    const { api, send } = client();
    await expect(api('get', '/api/examples/{id}', { path: { id: value } })).rejects.toThrow('Invalid path parameter');
    expect(send).not.toHaveBeenCalled();
  });

  it('returns nothing for a success without a body', async () => {
    const { api } = client(new Response(null, { status: 204 }));
    expect(await api('get', '/api/health')).toBeUndefined();
  });

  it('turns the API error body into one error', async () => {
    const issues = [{ path: ['title'], message: 'Too small' }];
    const { api, onUnauthorized } = client(
      json({ code: 'validation_failed', message: 'The request is not valid', issues, requestId: 'req-1' }, 400),
    );
    const error = await failure(api('post', '/api/examples', { body: { title: '', status: 'todo' } }));
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      code: 'validation_failed',
      status: 400,
      requestId: 'req-1',
      issues,
      message: 'The request is not valid',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('carries the wait of a rate-limited answer', async () => {
    const limited = { code: 'rate_limited', message: 'Too many requests', requestId: 'req-3' };
    const { api } = client(
      json(limited, 429, { 'retry-after': '90' }),
      json(limited, 429),
      json(limited, 429, { 'retry-after': 'soon' }),
    );
    const body = { email: 'a@example.test' };
    expect(await failure(api('post', '/api/auth/sign-in', { body }))).toMatchObject({
      code: 'rate_limited',
      status: 429,
      retryAfterSeconds: 90,
    });
    expect((await failure(api('post', '/api/auth/sign-in', { body }))).retryAfterSeconds).toBeUndefined();
    expect((await failure(api('post', '/api/auth/sign-in', { body }))).retryAfterSeconds).toBeUndefined();
  });

  it('reports a body that is not the API’s, with the request ID of the header', async () => {
    const { api } = client(new Response('<h1>Bad gateway</h1>', { status: 502, headers: { 'x-request-id': 'req-2' } }));
    expect(await failure(api('get', '/api/health'))).toMatchObject({
      code: 'invalid_response',
      status: 502,
      requestId: 'req-2',
      issues: [],
    });
  });

  it('reports a success that is not JSON', async () => {
    const { api } = client(new Response('<html></html>'));
    expect(await failure(api('get', '/api/health'))).toMatchObject({ code: 'invalid_response', status: 200 });
  });

  it('reports a request that never got an answer', async () => {
    const cause = new TypeError('Failed to fetch');
    const { api, onUnauthorized } = client(cause);
    expect(await failure(api('get', '/api/health'))).toMatchObject({ code: 'network_error', status: 0, cause });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('keeps the status of a success that is cut off halfway', async () => {
    const body = new ReadableStream({ start: (controller) => controller.error(new TypeError('terminated')) });
    const { api } = client(new Response(body, { status: 200 }));
    expect(await failure(api('get', '/api/health'))).toMatchObject({ code: 'network_error', status: 200 });
  });

  it('passes an abort by the caller through', async () => {
    const abort = new DOMException('Aborted', 'AbortError');
    const { api } = client(abort);
    expect(await failure(api('get', '/api/health', { signal: AbortSignal.abort() }))).toBe(abort);
  });

  it.each([
    ['the API error body', json({ code: 'unauthorized', message: 'Sign in to continue', requestId: 'req-3' }, 401)],
    ['no body', new Response(null, { status: 401 })],
  ])('on a 401 with %s asks for sign-in and still throws', async (_, response) => {
    const { api, onUnauthorized } = client(response);
    expect(await failure(api('get', '/api/health'))).toMatchObject({ code: 'unauthorized', status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('only accepts what the contract has', () => {
    const { api } = client();
    // Type-checked by `tsc`, never run.
    const _wrong = () => {
      // @ts-expect-error not a path of the contract
      void api('get', '/api/nothing');
      // @ts-expect-error not a method of this path
      void api('post', '/api/health');
      // @ts-expect-error the path parameter is required
      void api('get', '/api/examples/{id}');
      // @ts-expect-error the body is required
      void api('post', '/api/examples', {});
      // @ts-expect-error this operation takes no body
      void api('get', '/api/health', { body: {} });
    };
    expectTypeOf(_wrong).toBeFunction();
  });
});
