import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Resolver } from './ssrf-guard.js';
import { failureOf, MAX_RESPONSE_BYTES, retryAfterSeconds, type SenderOptions, send } from './webhook-sender.js';

// The request of a delivery against a real local receiver (#443): what it sends, what it refuses to send to, that it
// connects to the checked address and never resolves again, that it follows no redirect, and that a slow or huge answer
// is cut off. The receiver is on 127.0.0.1, so the "happy" cases allow loopback, as development does; the refusal cases
// use the guard of production against the same receiver and the receiver must see nothing.

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingMessage['headers'];
  body: string;
}

describe('the webhook sender', () => {
  let server: Server;
  let port: number;
  const seen: Seen[] = [];
  let respond: (request: IncomingMessage, response: ServerResponse) => void = (_, response) => {
    response.statusCode = 200;
    response.end('ok');
  };

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        seen.push({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        respond(request, response);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  afterEach(() => {
    seen.length = 0;
    respond = (_, response) => {
      response.statusCode = 200;
      response.end('ok');
    };
  });

  const development = (resolve: Resolver, extra: Partial<SenderOptions> = {}): SenderOptions => ({
    resolve,
    production: false,
    allowLoopback: true,
    ...extra,
  });
  const strict = (resolve: Resolver): SenderOptions => ({ resolve, production: true, allowLoopback: false });
  const request = (url: string) => ({
    url,
    body: '{"id":"e1","type":"issue.created"}',
    headers: { 'Thrustq-Signature': 't=1,v1=ab', 'Thrustq-Event': 'issue.created', 'Thrustq-Delivery': 'd1' },
  });
  const localhost: Resolver = async () => ['127.0.0.1'];

  it('posts the exact body with the headers, and a 2xx is delivered', async () => {
    const result = await send(request(`http://localhost:${port}/hooks/a?x=1`), development(localhost));
    expect(result).toMatchObject({ statusCode: 200, error: null });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/hooks/a?x=1', body: '{"id":"e1","type":"issue.created"}' });
    expect(seen[0]?.headers).toMatchObject({
      host: `localhost:${port}`,
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength('{"id":"e1","type":"issue.created"}')),
      'user-agent': 'Thrustq-Webhooks/1',
      'thrustq-signature': 't=1,v1=ab',
      'thrustq-event': 'issue.created',
      'thrustq-delivery': 'd1',
      connection: 'close',
    });
  });

  it('reads Retry-After of a 429, as seconds or as a date, and of nothing else', async () => {
    respond = (_, response) => response.writeHead(429, { 'Retry-After': '120' }).end();
    const limited = await send(request(`http://localhost:${port}/`), development(localhost));
    expect(limited).toMatchObject({ statusCode: 429, error: 'http_429', retryAfterSeconds: 120 });
    respond = (_, response) => response.writeHead(503, { 'Retry-After': '120' }).end();
    const down = await send(request(`http://localhost:${port}/`), development(localhost));
    expect(down).not.toHaveProperty('retryAfterSeconds');

    const now = Date.parse('2026-12-16T12:00:00.000Z');
    expect(retryAfterSeconds('Wed, 16 Dec 2026 12:01:30 GMT', now)).toBe(90);
    expect(retryAfterSeconds('Wed, 16 Dec 2026 11:00:00 GMT', now)).toBe(0);
    for (const header of [undefined, '', 'soon', '1.5', '-1']) expect(retryAfterSeconds(header, now)).toBeUndefined();
  });

  it('sends the length of the bytes, not of the characters', async () => {
    await send({ ...request(`http://localhost:${port}/`), body: '{"t":"Café ☕"}' }, development(localhost));
    expect(seen[0]?.body).toBe('{"t":"Café ☕"}');
  });

  it.each([[201], [204], [299]])('delivers on %s', async (status) => {
    respond = (_, response) => {
      response.statusCode = status;
      response.end();
    };
    expect(await send(request(`http://localhost:${port}/`), development(localhost))).toMatchObject({
      statusCode: status,
      error: null,
    });
  });

  it.each([[400], [404], [410], [429], [500], [503]])(
    'fails on %s, with the status and a fixed reason',
    async (status) => {
      respond = (_, response) => {
        response.statusCode = status;
        response.end('a body with a secret-looking whsec_abc and 10.0.0.1');
      };
      const result = await send(request(`http://localhost:${port}/`), development(localhost));
      expect(result).toMatchObject({ statusCode: status, error: `http_${status}` });
      // Nothing of the answer is in the result.
      expect(JSON.stringify(result)).not.toMatch(/whsec_|10\.0\.0\.1|secret/);
    },
  );

  it('follows no redirect: a 3xx is a failed attempt, and the Location is not requested', async () => {
    respond = (_, response) => {
      response.statusCode = 302;
      response.setHeader('Location', `http://127.0.0.1:${port}/elsewhere`);
      response.end();
    };
    const result = await send(request(`http://localhost:${port}/start`), development(localhost));
    expect(result).toMatchObject({ statusCode: 302, error: 'http_302' });
    expect(seen.map((one) => one.url)).toEqual(['/start']);
  });

  it('does not resolve again between the check and the connection (DNS rebinding)', async () => {
    // The first (and only) question is answered with loopback; any second question would get a public address that
    // nothing listens on. The request must reach the receiver, so it connected to the checked address.
    const answers = [['127.0.0.1'], ['93.184.216.34']];
    const resolve = vi.fn<Resolver>(async () => answers.shift() ?? []);
    const result = await send(request(`http://localhost.localhost:${port}/rebind`), development(resolve));
    expect(result).toMatchObject({ statusCode: 200, error: null });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.host).toBe(`localhost.localhost:${port}`);
  });

  it('asks the resolver again at the next attempt, and refuses when the name now points at a private address', async () => {
    const answers = [['127.0.0.1'], ['10.0.0.9']];
    const resolve = vi.fn<Resolver>(async () => answers.shift() ?? []);
    const options = development(resolve);
    expect(await send(request(`http://localhost:${port}/1`), options)).toMatchObject({ statusCode: 200 });
    expect(await send(request(`http://localhost:${port}/2`), options)).toMatchObject({
      statusCode: null,
      error: 'blocked:address_not_allowed',
    });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(seen.map((one) => one.url)).toEqual(['/1']);
  });

  describe('a receiver at a private address is refused and sees nothing', () => {
    it.each([
      ['by address, in production', (p: number) => `https://127.0.0.1:${p}/`, 'blocked:address_not_allowed'],
      [
        'by a name that resolves to loopback, in production',
        (p: number) => `https://hooks.example.test:${p}/`,
        'blocked:address_not_allowed',
      ],
      ['by the name localhost, in production', (p: number) => `https://localhost:${p}/`, 'blocked:host_not_allowed'],
      ['by plain http, in production', (p: number) => `http://127.0.0.1:${p}/`, 'blocked:address_not_allowed'],
    ])('%s', async (_, url, error) => {
      const result = await send(request(url(port)), strict(localhost));
      expect(result).toMatchObject({ statusCode: null, error });
      expect(seen).toHaveLength(0);
    });

    it('also in development when the address is not loopback: the metadata address and the private ranges', async () => {
      for (const address of [
        '169.254.169.254',
        '10.0.0.1',
        '192.168.0.1',
        '100.64.0.1',
        '::ffff:10.0.0.1',
        'fd12::1',
      ]) {
        const resolve: Resolver = async () => [address];
        const result = await send(request(`http://hooks.example.test:${port}/`), development(resolve));
        expect(result.statusCode).toBeNull();
        expect(result.error).toMatch(/^blocked:/);
      }
      expect(seen).toHaveLength(0);
    });
  });

  it('tries the next address of the name when one does not take the connection', async () => {
    // Nothing listens on ::1:port (the receiver is on 127.0.0.1 only): that address is refused or unreachable.
    const resolve: Resolver = async () => ['::1', '127.0.0.1'];
    const result = await send(request(`http://localhost:${port}/two`), development(resolve));
    expect(result).toMatchObject({ statusCode: 200, error: null });
  });

  it('reports a refused connection without a message from Node', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const result = await send(request(`http://localhost:${closedPort}/`), development(localhost));
    expect(result).toEqual({ statusCode: null, error: 'connection_refused', durationMs: expect.any(Number) });
  });

  it('times out an answer that never comes, and keeps the status of one that began and stalled', async () => {
    respond = () => {};
    const slow = await send(request(`http://localhost:${port}/`), development(localhost, { timeoutMs: 150 }));
    expect(slow).toMatchObject({ statusCode: null, error: 'timeout' });
    expect(slow.durationMs).toBeGreaterThanOrEqual(100);
    expect(slow.durationMs).toBeLessThan(2000);

    respond = (_, response) => {
      response.statusCode = 200;
      response.write('start');
      // never ends
    };
    const stalled = await send(request(`http://localhost:${port}/`), development(localhost, { timeoutMs: 150 }));
    expect(stalled).toMatchObject({ statusCode: 200, error: null });
  });

  it('times out a resolver that hangs', async () => {
    const hang: Resolver = () => new Promise(() => {});
    const result = await send(request('https://slow.example.test/'), {
      resolve: hang,
      production: true,
      allowLoopback: false,
      timeoutMs: 100,
    });
    expect(result).toMatchObject({ statusCode: null, error: 'timeout' });
  });

  it('reads at most the size cap of an answer and then closes the connection', async () => {
    let written = 0;
    let closed = false;
    respond = (_, response) => {
      response.statusCode = 200;
      response.on('close', () => {
        closed = true;
      });
      const chunk = Buffer.alloc(16 * 1024, 'x');
      const timer = setInterval(() => {
        if (closed || response.destroyed) return clearInterval(timer);
        written += chunk.length;
        response.write(chunk);
      }, 1);
    };
    const result = await send(request(`http://localhost:${port}/`), development(localhost));
    expect(result).toMatchObject({ statusCode: 200, error: null });
    // The receiver was cut off long before it could write a megabyte.
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(written).toBeLessThan(MAX_RESPONSE_BYTES * 8);
  });

  it('maps Node errors to fixed reasons', () => {
    expect(failureOf({ code: 'ECONNREFUSED' })).toBe('connection_refused');
    expect(failureOf({ code: 'ECONNRESET' })).toBe('connection_reset');
    expect(failureOf({ code: 'EHOSTUNREACH' })).toBe('unreachable');
    expect(failureOf({ code: 'ETIMEDOUT' })).toBe('timeout');
    expect(failureOf({ code: 'CERT_HAS_EXPIRED' })).toBe('tls_error');
    expect(failureOf({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })).toBe('tls_error');
    expect(failureOf({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })).toBe('tls_error');
    expect(failureOf({ code: 'HPE_INVALID_CONSTANT' })).toBe('invalid_response');
    expect(failureOf(new Error('getaddrinfo ENOTFOUND internal.example 10.1.2.3'))).toBe('connection_failed');
    expect(failureOf(null)).toBe('connection_failed');
  });

  describe('the options of the request', () => {
    it('connects to the address with the name as the TLS name, on a fresh connection, for https', async () => {
      const calls: Record<string, unknown>[] = [];
      const requestFor = () =>
        ((options: Record<string, unknown>) => {
          calls.push(options);
          throw Object.assign(new Error('stop'), { code: 'ECONNREFUSED' });
        }) as never;
      await send(request('https://hooks.example.test:8443/a/b?c=d'), {
        resolve: async () => ['93.184.216.34'],
        production: true,
        allowLoopback: false,
        requestFor,
      }).catch(() => {});
      expect(calls[0]).toMatchObject({
        method: 'POST',
        host: '93.184.216.34',
        port: 8443,
        path: '/a/b?c=d',
        servername: 'hooks.example.test',
        agent: false,
      });
      expect((calls[0]?.headers as Record<string, string> | undefined)?.Host).toBe('hooks.example.test:8443');
    });
  });
});
