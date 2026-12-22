import { describe, expect, it } from 'vitest';
import { ApiError, checkToken, createdId, idempotencyKey, parseBaseUrl, ThrustqClient } from './client.ts';
import { TOKEN } from './test-support.ts';

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function client(responses: (() => Response | Promise<Response>)[], extra: { writesPerMinute?: number } = {}) {
  const sleeps: number[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  let clock = 0;
  const made = new ThrustqClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: TOKEN,
    writesPerMinute: extra.writesPerMinute,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses.shift();
      if (!next) throw new Error('no more answers');
      return next();
    }) as unknown as typeof fetch,
  });
  return { made, sleeps, calls };
}

describe('the address and the token', () => {
  it('takes https, and http only for this machine', () => {
    expect(parseBaseUrl('https://thrustq.example.com/')).toBe('https://thrustq.example.com');
    expect(parseBaseUrl('http://localhost:3001')).toBe('http://localhost:3001');
    expect(parseBaseUrl('http://127.0.0.1:3001')).toBe('http://127.0.0.1:3001');
    expect(() => parseBaseUrl('http://thrustq.example.com')).toThrow(/https/);
    expect(() => parseBaseUrl('')).toThrow(/not an address/);
  });

  it('asks for a token that looks like one and never repeats a wrong one', () => {
    expect(checkToken(TOKEN)).toBe(TOKEN);
    expect(() => checkToken(undefined)).toThrow(/not set/);
    expect(() => checkToken('ghp_secretsecretsecretsecretsecret')).toThrow(/does not look like/);
    try {
      checkToken('ghp_secretsecretsecretsecretsecret');
    } catch (error) {
      expect(String(error)).not.toContain('secretsecret');
    }
  });

  it('makes the same key for the same item and another for another scope or source', () => {
    expect(idempotencyKey('lin-import', 'team/a', 'i1')).toBe(idempotencyKey('lin-import', 'team/a', 'i1'));
    expect(idempotencyKey('lin-import', 'team/a', 'i1')).not.toBe(idempotencyKey('lin-import', 'team/b', 'i1'));
    expect(idempotencyKey('lin-import', 'team/a', 'i1')).not.toBe(idempotencyKey('jira-import', 'team/a', 'i1'));
    expect(idempotencyKey('lin-import', 'team/a', 'i1')).toMatch(/^lin-import-[0-9a-f]{12}-i1$/);
    // Any text gives a key the API accepts: printable ASCII, no space, at most 128 characters.
    for (const item of ['l-good first issue', 'l-błąd', `l-${'x'.repeat(500)}`, `iENG-${'9'.repeat(60)}`]) {
      expect(idempotencyKey('linear-import', 'a'.repeat(300), item)).toMatch(/^[\x21-\x7e]{1,128}$/);
    }
    expect(idempotencyKey('lin-import', 'a/b', 'l-a b')).not.toBe(idempotencyKey('lin-import', 'a/b', 'l-a c'));
  });
});

describe('the id of what a write created', () => {
  // The same vector as apps/api/src/issue-api/idempotency.spec.ts: the API derives these ids, the importer repeats it.
  it('is the one the API derives from the person and the key', () => {
    const of = (row: 'issue' | 'comment') =>
      createdId('01900000-0000-7000-8000-000000000001', 'gh-import-0123456789ab-i1', row);
    expect(of('issue')).toBe('4816ca6f-4887-7602-bfb3-16f3a426babc');
    expect(of('comment')).toBe('d09e7a64-34c1-7dcf-b356-b1b7720f0909');
  });
});

describe('the client', () => {
  it('sends the token only in the Authorization header, and the key with a write', async () => {
    const { made, calls } = client([() => answer(200, { ok: true }), () => answer(201, { id: 1 })]);
    await made.get('/api/auth/me');
    await made.post('/api/x', { a: 1 }, 'key-1');
    const [first, second] = calls;
    expect((first?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(first?.url).not.toContain(TOKEN);
    expect((second?.init.headers as Record<string, string> | undefined)?.['Idempotency-Key']).toBe('key-1');
    expect(second?.init.body).toBe('{"a":1}');
  });

  it('waits for the Retry-After of a 429 and retries with the same key', async () => {
    const { made, sleeps, calls } = client([
      () => answer(429, { code: 'rate_limited', message: 'slow' }, { 'retry-after': '7' }),
      () => answer(201, { id: 1 }),
    ]);
    await expect(made.post('/api/x', {}, 'k')).resolves.toEqual({ id: 1 });
    expect(sleeps).toEqual([7250]);
    expect(calls.map((call) => (call.init.headers as Record<string, string>)['Idempotency-Key'])).toEqual(['k', 'k']);
  });

  it('retries a 500 and a network failure, then gives up with the answer of the API', async () => {
    const { made } = client([
      () => {
        throw new TypeError('fetch failed');
      },
      () => answer(503, { code: 'service_unavailable', message: 'busy' }),
      () => answer(201, { id: 2 }),
    ]);
    await expect(made.post('/api/x', {}, 'k')).resolves.toEqual({ id: 2 });
    const failing = client(
      Array.from({ length: 6 }, () => () => answer(500, { code: 'internal_error', message: 'boom', requestId: 'r-9' })),
    );
    await expect(failing.made.get('/api/x')).rejects.toThrow('500 internal_error: boom (request r-9)');
  });

  it('does not retry a refusal, and carries the code and request id', async () => {
    const { made, calls } = client([() => answer(409, { code: 'conflict', message: 'No', requestId: 'r-1' })]);
    const error = await made.post('/api/x', {}, 'k').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'conflict', requestId: 'r-1' });
    expect(calls).toHaveLength(1);
  });

  it('says which field a 400 is about', async () => {
    const { made } = client([
      () =>
        answer(400, {
          code: 'validation_failed',
          message: 'The request is not valid',
          requestId: 'r-2',
          issues: [
            { path: ['title'], message: 'Too big' },
            { path: ['label_ids', 0], message: 'Invalid UUID' },
          ],
        }),
    ]);
    await expect(made.post('/api/x', {}, 'k')).rejects.toThrow(
      '400 validation_failed: The request is not valid (title: Too big; label_ids.0: Invalid UUID) (request r-2)',
    );
  });

  it.each([
    ['says a create was replayed when the first answer says so', [], true],
    ['says it too after a 429, which ran nothing', [429], true],
    ['cannot say it after a 500, which may have run the write', [500], false],
  ])('%s', async (_, before, replayed) => {
    const { made } = client([
      ...before.map((status) => () => answer(status, {})),
      () => answer(201, { id: 1 }, { 'idempotent-replayed': 'true' }),
    ]);
    await expect(made.create('/api/x', {}, 'k')).resolves.toEqual({ value: { id: 1 }, replayed });
  });

  it('cannot say a create was replayed after a network error, which may have run the write', async () => {
    const { made } = client([
      () => Promise.reject(new TypeError('fetch failed')),
      () => answer(201, { id: 1 }, { 'idempotent-replayed': 'true' }),
    ]);
    await expect(made.create('/api/x', {}, 'k')).resolves.toEqual({ value: { id: 1 }, replayed: false });
  });

  it('keeps under the writes of a minute: the 3rd write waits until the first two are a minute old', async () => {
    const { made, sleeps } = client(
      Array.from({ length: 4 }, () => () => answer(201, {})),
      { writesPerMinute: 2 },
    );
    for (let index = 0; index < 4; index++) await made.post('/api/x', {}, `k${index}`);
    expect(sleeps).toEqual([60_050]);
  });

  it('does not slow reads', async () => {
    const { made, sleeps } = client(
      Array.from({ length: 5 }, () => () => answer(200, {})),
      { writesPerMinute: 1 },
    );
    for (let index = 0; index < 5; index++) await made.get('/api/x');
    expect(sleeps).toEqual([]);
  });

  it('scrubs the token out of a message', () => {
    const { made } = client([]);
    expect(made.scrub(`failed with ${TOKEN} inside`)).toBe('failed with tq_pat_… inside');
  });
});
