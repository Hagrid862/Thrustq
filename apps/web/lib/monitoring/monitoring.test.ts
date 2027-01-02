import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { shouldReport } from './should-report';
import { addressKey, createTunnel, ingestUrl, MAX_ENVELOPE_BYTES, TUNNEL_LIMITS } from './tunnel';

const apiError = (status: number, code: 'unauthorized' | 'not_found' | 'network_error' | 'conflict') =>
  new ApiRequestError('no', { code, status });

describe('shouldReport', () => {
  it('reports a fault of the app', () => {
    expect(shouldReport(new TypeError('x is not a function'))).toBe(true);
    expect(shouldReport(apiError(409, 'conflict'))).toBe(true);
  });

  it.each([
    ['no network', new TypeError('Failed to fetch')],
    ['a chunk that did not load', Object.assign(new Error('x'), { name: 'ChunkLoadError' })],
    ['an abort', new DOMException('aborted', 'AbortError')],
    ['401', apiError(401, 'unauthorized')],
    ['404', apiError(404, 'not_found')],
    ['a request without an answer', apiError(0, 'network_error')],
    ['a server error that the server reports', Object.assign(new Error('x'), { digest: '1' })],
    ['not an error', 'Script error.'],
    ['nothing', null],
  ])('skips %s', (_name, error) => {
    expect(shouldReport(error)).toBe(false);
  });
});

describe('error tunnel', () => {
  const dsn = 'https://public@o1.ingest.de.sentry.io/2';
  const eventId = 'e1'.repeat(16);
  const envelope = [
    JSON.stringify({ event_id: eventId, dsn: 'https://other@other.example.com/9' }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify({
      event_id: eventId,
      request: { headers: { cookie: 'secret' } },
      exception: { values: [{ type: 'Error', value: 'anna@example.com' }] },
    }),
  ].join('\n');
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request('https://app.example.com/error_tunnel', { method: 'POST', body, headers });

  it('sends the scrubbed event to its own project only', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    const response = await createTunnel({ dsn, send })(post(envelope, { 'sec-fetch-site': 'same-origin' }));

    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('https://o1.ingest.de.sentry.io/api/2/envelope/?sentry_version=7&sentry_key=public');
    expect(init?.body).toContain('[email]');
    expect(init?.body).not.toMatch(/anna|secret|evil/);
  });

  it('refuses another site, a large body, and what is not an error event', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    const tunnel = createTunnel({ dsn, send });
    expect((await tunnel(post(envelope, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await tunnel(post('x'.repeat(MAX_ENVELOPE_BYTES + 1)))).status).toBe(413);
    expect((await tunnel(post('{}\n{"type":"session"}\n{}'))).status).toBe(400);
    expect((await tunnel(post('not an envelope'))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  const from = (address: string, body = envelope) => post(body, { 'x-real-ip': address });
  const behindProxy = (send: typeof fetch) => createTunnel({ dsn, clientIpHeader: 'x-real-ip', send });

  it('counts the address in the header the proxy writes, and believes no other', async () => {
    const tunnel = behindProxy(vi.fn<typeof fetch>(async () => new Response()));
    const status = async (headers: Record<string, string>) => (await tunnel(post(envelope, headers))).status;
    for (let index = 0; index < TUNNEL_LIMITS.perAddress; index++) {
      expect(await status({ 'x-real-ip': 'a', 'x-forwarded-for': `forged-${index}, node` })).toBe(200);
    }
    expect(await status({ 'x-real-ip': 'a' })).toBe(429);
    expect(await status({ 'x-real-ip': 'b', 'x-forwarded-for': 'a, node' })).toBe(200);
    // Without the header there is one count for all, whatever else the request says.
    for (let index = 0; index < TUNNEL_LIMITS.perAddress; index++) {
      expect(await status({ 'x-forwarded-for': `c${index}` })).toBe(200);
    }
    expect(await status({ 'x-forwarded-for': 'd' })).toBe(429);
  });

  it('limits one address, then everyone in an hour, then in a day', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn<typeof fetch>(async () => new Response());
      const tunnel = behindProxy(send);
      const status = async (address: string) => (await tunnel(from(address))).status;
      for (let index = 0; index < TUNNEL_LIMITS.perAddress; index++) expect(await status('a')).toBe(200);
      expect(await status('a')).toBe(429);
      expect(await status('b')).toBe(200);
      for (let index = 0; index < 19; index++) expect(await status(`c${index}`)).toBe(200);
      expect(await status('d')).toBe(429);
      vi.advanceTimersByTime(60 * 60 * 1000);
      for (let index = 0; index < 30; index++) expect(await status(`e${index}`)).toBe(200);
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(await status('f')).toBe(429);
      expect(send).toHaveBeenCalledTimes(TUNNEL_LIMITS.daily);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses over the limit without reading the body, and counts a body that has no length', async () => {
    const tunnel = behindProxy(vi.fn<typeof fetch>(async () => new Response()));
    for (let index = 0; index < TUNNEL_LIMITS.perAddress; index++) await tunnel(from('a', 'junk'));
    const flood = from('a');
    expect((await tunnel(flood)).status).toBe(429);
    expect(flood.bodyUsed).toBe(false);

    const chunked = new Request('https://app.example.com/error_tunnel', {
      method: 'POST',
      headers: { 'x-real-ip': 'b' },
      body: new Blob(['x'.repeat(MAX_ENVELOPE_BYTES + 1)]).stream(),
      duplex: 'half',
    } as RequestInit);
    expect((await tunnel(chunked)).status).toBe(413);
  });

  const item = (event: unknown) => ['{}', '{"type":"event"}', JSON.stringify(event)].join('\n');
  const exception = { values: [{ type: 'Error', value: 'x' }] };

  it.each([
    ['an empty object', item({})],
    ['an array', item([])],
    ['no id', item({ exception })],
    ['an id that is not one', item({ event_id: 'e1', exception })],
    ['nothing about an error', item({ event_id: eventId })],
    ['no exception values', item({ event_id: eventId, exception: { values: [] } })],
    [
      'an event after more items than a browser sends',
      `{}\n${'{"type":"session"}\n{}\n'.repeat(4)}${item({ event_id: eventId, exception }).slice(3)}`,
    ],
  ])('refuses %s', async (_name, body) => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    expect((await createTunnel({ dsn, send })(post(body))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('counts only what it forwards against the shared limits', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    const tunnel = behindProxy(send);
    const tooLarge = 'x'.repeat(MAX_ENVELOPE_BYTES + 1);
    for (let index = 0; index < TUNNEL_LIMITS.daily; index++) {
      expect((await tunnel(from(`junk${index}`, 'junk'))).status).toBe(400);
      expect((await tunnel(from(`empty${index}`, item({})))).status).toBe(400);
      expect((await tunnel(from(`large${index}`, tooLarge))).status).toBe(413);
    }
    for (let index = 0; index < TUNNEL_LIMITS.hourly; index++) {
      expect((await tunnel(from(`real${index}`))).status).toBe(200);
    }
    expect((await tunnel(from('one-more'))).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(TUNNEL_LIMITS.hourly);
  });

  it('counts one IPv6 /64 as one address', async () => {
    const tunnel = behindProxy(vi.fn<typeof fetch>(async () => new Response()));
    for (let index = 0; index < TUNNEL_LIMITS.perAddress; index++) {
      expect((await tunnel(from(`2001:db8:1:2::${index + 1}`, 'junk'))).status).toBe(400);
    }
    expect((await tunnel(from('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff'))).status).toBe(429);
    expect((await tunnel(from('2001:db8:1:3::1'))).status).toBe(200);
  });

  it.each([
    ['192.0.2.1', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['::ffff:c000:201', '192.0.2.1'],
    ['2001:db8::1', '2001:db8:0:0'],
    ['2001:db8:0:0:1::', '2001:db8:0:0'],
    ['::1', '0:0:0:0'],
    ['fe80::1%en0', 'fe80::1%en0'],
    ['unknown', 'unknown'],
  ])('counts %s as %s', (address, key) => {
    expect(addressKey(address)).toBe(key);
  });

  it('is off without a DSN', async () => {
    expect((await createTunnel({ dsn: undefined })(post(envelope))).status).toBe(404);
    expect(ingestUrl('http://public@host/2')).toBeNull();
    expect(ingestUrl('nonsense')).toBeNull();
  });
});
