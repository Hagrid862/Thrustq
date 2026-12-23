// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const dsn = 'https://public@o1.ingest.de.sentry.io/2';

// One for the file: the SDK keeps the `fetch` it saw first.
const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response());

afterEach(() => {
  fetch.mockClear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  sessionStorage.clear();
});

describe('the browser’s sender', () => {
  async function load() {
    vi.stubGlobal('fetch', fetch);
    vi.resetModules();
    const { sendError } = await import('./browser');
    return { sendError, fetch };
  }

  it('sends through the tunnel, scrubbed, with the environment of the build', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_ENVIRONMENT', 'staging');
    const { sendError, fetch } = await load();
    sendError(dsn, new Error('No row for anna@example.com'));

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/error_tunnel');
    const body = String(init?.body);
    expect(body).toContain('"environment":"staging"');
    expect(body).toContain('[email]');
    expect(body).not.toContain('anna');
  });

  it('sends an error once per session and five per page load', async () => {
    const first = await load();
    const error = new Error('again');
    first.sendError(dsn, error);
    first.sendError(dsn, error);
    for (let index = 0; index < 9; index++) first.sendError(dsn, new Error(`kind ${'abcdefghi'[index]}`));
    await vi.waitFor(() => expect(first.fetch).toHaveBeenCalledTimes(5));

    // A reload: the module starts again, the session's list stays.
    fetch.mockClear();
    const second = await load();
    second.sendError(dsn, error);
    second.sendError(dsn, new Error('new after reload'));
    await vi.waitFor(() => expect(second.fetch).toHaveBeenCalledTimes(1));
  });
});

describe('the web server’s sender', () => {
  it('sends the route’s pattern and no address, once', async () => {
    const sent: string[] = [];
    const { captureServerError } = await import('./server');
    const { flush, close } = await import('@sentry/node');
    const transport = () => ({
      send: async (envelope: unknown) => {
        sent.push(JSON.stringify(envelope));
        return {};
      },
      flush: async () => true,
    });
    const error = new Error('No row for anna@example.com');
    captureServerError(dsn, error, '/[workspace]/inbox', transport);
    captureServerError(dsn, error, '/[workspace]/inbox', transport);
    await flush(1000);
    await close();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('/[workspace]/inbox');
    expect(sent[0]).not.toContain('anna');
  });
});
