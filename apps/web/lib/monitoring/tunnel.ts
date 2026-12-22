// The server side of the browser's error tunnel. It is not a relay: it reads the error event out of the envelope,
// scrubs it again, and sends it to this app's own project, whatever the envelope names.
import { createThrottle, scrubEvent } from '@thrustq/shared/monitoring';

export const MAX_ENVELOPE_BYTES = 64 * 1024;

/** The ingest URL of a DSN (`https://<key>@<host>/<project>`), or null when it isn't one. */
export function ingestUrl(dsn: string): string | null {
  const url = URL.parse(dsn);
  const project = url?.pathname.slice(1);
  if (!url || url.protocol !== 'https:' || !url.username || !project || !/^\d+$/.test(project)) return null;
  return `https://${url.host}/api/${project}/envelope/?sentry_version=7&sentry_key=${url.username}`;
}

/** The envelope to send on: the first error event, scrubbed. Null when there is none. */
export function scrubEnvelope(envelope: string): string | null {
  const lines = envelope.split('\n');
  // The first line is the envelope's header; then pairs of an item's header and its payload.
  for (let index = 1; index + 1 < lines.length; index += 2) {
    try {
      const header = JSON.parse(lines[index] ?? '') as { type?: unknown } | null;
      if (header?.type !== 'event') continue;
      const event: unknown = JSON.parse(lines[index + 1] ?? '');
      if (typeof event !== 'object' || event === null) return null;
      const clean = scrubEvent(event) as { event_id?: unknown };
      return [JSON.stringify({ event_id: clean.event_id }), '{"type":"event"}', JSON.stringify(clean)].join('\n');
    } catch {
      return null;
    }
  }
  return null;
}

export function createTunnel({ dsn, send = fetch }: { dsn: string | undefined; send?: typeof fetch }) {
  const target = dsn ? ingestUrl(dsn) : null;
  // Anyone can post here, so the server forwards a bounded number of events whatever arrives.
  const allow = createThrottle({ limit: 30, windowMs: 60 * 60 * 1000 });
  let count = 0;

  return async (request: Request): Promise<Response> => {
    const answer = (status: number) => new Response(null, { status });
    if (!target) return answer(404);
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return answer(403);
    if (Number(request.headers.get('content-length') ?? 0) > MAX_ENVELOPE_BYTES) return answer(413);
    const body = await request.text();
    if (body.length > MAX_ENVELOPE_BYTES) return answer(413);
    const envelope = scrubEnvelope(body);
    if (!envelope) return answer(400);
    // A new key each time: the limit is on the number of events, and the browser drops repeats itself.
    if (!allow(String(count++))) return answer(429);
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
