// The server side of the browser's error tunnel. It is not a relay: it reads the error event out of the envelope,
// scrubs it again, and sends it to this app's own project, whatever the envelope names.
import { isIP } from 'node:net';
import { createCounter, DAY, HOUR, scrubEvent } from '@thrustq/shared/monitoring';

export const MAX_ENVELOPE_BYTES = 64 * 1024;

/** The ingest URL of a DSN (`https://<key>@<host>/<project>`), or null when it isn't one. */
export function ingestUrl(dsn: string): string | null {
  const url = URL.parse(dsn);
  const project = url?.pathname.slice(1);
  if (url?.protocol !== 'https:' || !url.username || !project || !/^\d+$/.test(project)) return null;
  return `https://${url.host}/api/${project}/envelope/?sentry_version=7&sentry_key=${url.username}`;
}

/** A browser's envelope holds one item. Only the first few are looked at. */
const MAX_ITEMS = 4;

/** What the SDK always writes: an id of 32 hex digits, and the error itself. */
function isErrorEvent(event: unknown): event is object {
  if (typeof event !== 'object' || event === null) return false;
  const { event_id, exception, message } = event as { event_id?: unknown; exception?: unknown; message?: unknown };
  const values = (exception as { values?: unknown } | null | undefined)?.values;
  if (typeof event_id !== 'string' || !/^[0-9a-f]{32}$/i.test(event_id)) return false;
  return (Array.isArray(values) && values.length > 0) || typeof message === 'string';
}

/** The envelope to send on: the first error event, scrubbed. Null when there is none. */
export function scrubEnvelope(envelope: string): string | null {
  const lines = envelope.split('\n', 1 + 2 * MAX_ITEMS);
  // The first line is the envelope's header; then pairs of an item's header and its payload.
  for (let index = 1; index + 1 < lines.length; index += 2) {
    try {
      const header = JSON.parse(lines[index] ?? '') as { type?: unknown } | null;
      if (header?.type !== 'event') continue;
      const event: unknown = JSON.parse(lines[index + 1] ?? '');
      if (!isErrorEvent(event)) return null;
      const clean = scrubEvent(event) as { event_id?: unknown };
      return [JSON.stringify({ event_id: clean.event_id }), '{"type":"event"}', JSON.stringify(clean)].join('\n');
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * For one address an hour: the requests that are read. For everyone, an hour and a day: the error events that are
 * forwarded.
 */
export const TUNNEL_LIMITS = { perAddress: 10, hourly: 30, daily: 60 };

/**
 * The client's address: what the proxy in front of us wrote in the one header it is configured to write
 * (`TRUSTED_CLIENT_IP_HEADER`, Railway's edge: x-real-ip). No other header is believed: without that one, or with none
 * configured, every request shares one count.
 */
const addressOf = (request: Request, header: string | undefined) =>
  (header && request.headers.get(header)?.trim()) || 'unknown';

/**
 * What the limit of one address counts by: an IPv4 address, also one written as IPv6 (`::ffff:192.0.2.1`), or the /64
 * of an IPv6 address, which one subscriber has to themselves.
 */
export function addressKey(address: string): string {
  if (isIP(address) !== 6) return address;
  // The URL parser writes an IPv6 address in one form: lower case, no leading zeros, an IPv4 tail as two hex groups.
  const host = URL.parse(`http://[${address}]`)?.hostname.slice(1, -1);
  if (!host) return address;
  const [head = '', tail] = host.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16));
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return groups.slice(0, 4).join(':');
}

/** The body as text, or null past `MAX_ENVELOPE_BYTES`. A body need not say its length, so it is counted as read. */
async function readLimited(request: Request): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_ENVELOPE_BYTES) return null;
    chunks.push(chunk);
  }
  return new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

type TunnelOptions = { dsn: string | undefined; clientIpHeader?: string | undefined; send?: typeof fetch };

export function createTunnel({ dsn, clientIpHeader, send = fetch }: TunnelOptions) {
  const target = dsn ? ingestUrl(dsn) : null;
  // The limit of one address is checked before the body is read. The shared limits count only the error events that
  // are about to be forwarded.
  const address = createCounter({ limit: TUNNEL_LIMITS.perAddress, windowMs: HOUR });
  const hour = createCounter({ limit: TUNNEL_LIMITS.hourly, windowMs: HOUR });
  const day = createCounter({ limit: TUNNEL_LIMITS.daily, windowMs: DAY });

  return async (request: Request): Promise<Response> => {
    const answer = (status: number) => new Response(null, { status });
    if (!target) return answer(404);
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return answer(403);
    if (Number(request.headers.get('content-length') ?? 0) > MAX_ENVELOPE_BYTES) return answer(413);
    if (!address(addressKey(addressOf(request, clientIpHeader)))) return answer(429);
    const body = await readLimited(request);
    if (body === null) return answer(413);
    const envelope = scrubEnvelope(body);
    if (!envelope) return answer(400);
    if (!hour() || !day()) return answer(429);
    try {
      await send(target, {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelope,
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return answer(502);
    }
    return answer(200);
  };
}
