// The browser's error tracker, loaded on the first error. It sends through `/error_tunnel` on this origin, so the
// Content Security Policy stays `connect-src 'self'`.
import { BrowserClient, defaultStackParser, makeFetchTransport, Scope } from '@sentry/browser';
import { scrubEvent } from '@thrustq/shared/monitoring';
import { ERROR_TUNNEL_PATH } from './paths';

const PER_PAGE_LOAD = 5;
const SEEN_KEY = 'thrustq.reported-errors';

let scope: Scope | undefined;
const seenHere = new Set<string>();

/** Once per session for each error (kept across reloads in sessionStorage), and a few per page load. */
function isNew(error: Error): boolean {
  const key = `${error.name}:${error.message}:${error.stack?.split('\n')[1]?.trim() ?? ''}`.slice(0, 300);
  if (seenHere.has(key) || seenHere.size >= PER_PAGE_LOAD) return false;
  seenHere.add(key);
  try {
    const stored: string[] = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]');
    // A hash, so the message itself is not written to storage.
    const hash = String([...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) | 0, 0));
    if (stored.includes(hash)) return false;
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...stored, hash].slice(-50)));
  } catch {
    // Storage is blocked or full: the limit per page load still holds.
  }
  return true;
}

function createScope(dsn: string): Scope {
  const client = new BrowserClient({
    dsn,
    tunnel: ERROR_TUNNEL_PATH,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || 'production',
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    integrations: [],
    maxBreadcrumbs: 0,
    sendClientReports: false,
    beforeSend: (event) => scrubEvent(event),
  });
  const created = new Scope();
  created.setClient(client);
  client.init();
  return created;
}

export function sendError(dsn: string, error: unknown): void {
  if (!(error instanceof Error) || !isNew(error)) return;
  scope ??= createScope(dsn);
  scope.captureException(error);
}
