import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { shellConfig } from './config';
import { installWorker, type WorkerScope, workerScript } from './worker';

const ORIGIN = 'https://thrustq.test';
const CSP = "default-src 'self'; script-src 'nonce-aaa' 'strict-dynamic'";

/** A cache that lists its keys in the order they were added, like the browser's. */
function fakeCache() {
  const entries = new Map<string, Response>();
  const key = (request: string | Request) => (typeof request === 'string' ? request : request.url);
  return {
    entries,
    async match(request: string | Request) {
      return entries.get(key(request))?.clone();
    },
    async put(request: string | Request, response: Response) {
      // As the browser: a replaced entry moves to the end.
      entries.delete(key(request));
      entries.set(key(request), response);
    },
    async add(request: string) {
      entries.set(request, new Response(`file ${request}`, { status: 200 }));
    },
    async delete(request: string | Request) {
      return entries.delete(key(request));
    },
    async keys() {
      return [...entries.keys()].map((url) => new Request(url));
    },
  };
}

const html = (body = '<html>shell</html>', headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } });

function setup(fetchImpl: (input: string | Request, init?: RequestInit) => Promise<Response>) {
  const stores = new Map<string, ReturnType<typeof fakeCache>>();
  const listeners = new Map<string, (event: never) => void>();
  const fetch = vi.fn(fetchImpl);
  const claim = vi.fn(async () => {});
  const skipWaiting = vi.fn(async () => {});
  const scope: WorkerScope = {
    location: { origin: ORIGIN },
    caches: {
      async open(name) {
        if (!stores.has(name)) stores.set(name, fakeCache());
        return stores.get(name) as ReturnType<typeof fakeCache>;
      },
      async keys() {
        return [...stores.keys()];
      },
      async delete(name) {
        return stores.delete(name);
      },
    },
    clients: { claim },
    skipWaiting,
    fetch,
    addEventListener: (type: string, listener: (event: never) => void) => {
      listeners.set(type, listener);
    },
  } as WorkerScope;
  const worker = installWorker(scope, shellConfig('build-1'));
  const cache = async () => (await scope.caches.open(worker.cacheName)) as unknown as ReturnType<typeof fakeCache>;
  return { scope, worker, stores, listeners, fetch, claim, skipWaiting, cache };
}

/** A fetch event, and the work the worker hands to `waitUntil`, awaited. */
function fetchEvent(url: string, init: { mode?: RequestMode; method?: string } = {}) {
  const request = new Request(url, { method: init.method ?? 'GET' });
  Object.defineProperty(request, 'mode', { value: init.mode ?? 'navigate' });
  const pending: Promise<unknown>[] = [];
  let answer: Promise<Response> | Response | undefined;
  return {
    event: {
      request,
      respondWith: (response: Promise<Response> | Response) => {
        answer = response;
      },
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    },
    answered: () => answer !== undefined,
    response: async () => {
      const response = await answer;
      await Promise.all(pending);
      return response as Response;
    },
  };
}

const PAGE = `${ORIGIN}/acme/my-issues`;

describe('which pages the shell keeps', () => {
  const { worker } = setup(async () => html());
  const kept = (path: string) => worker.isShellPage(new URL(path, ORIGIN));

  it('keeps the pages of a workspace', () => {
    expect(kept('/acme/my-issues')).toBe(true);
    expect(kept('/acme/issue/WEB-42')).toBe(true);
    expect(kept('/acme/project/WEB?first-run=1')).toBe(true);
  });

  it('keeps no page that can carry a token, and no page that is not a workspace', () => {
    for (const path of [
      '/invite?token=abc',
      '/invite/abc',
      '/sign-in/confirm?token=abc',
      '/sign-in',
      '/unsubscribe?token=abc',
      '/unsubscribe/abc',
      '/api/auth/verify?token=abc',
      '/_next/static/chunks/a.js',
      '/dev/board',
    ]) {
      expect(kept(path), path).toBe(false);
    }
  });

  it('keeps neither the start page nor the bare workspace address, which redirect', () => {
    expect(kept('/')).toBe(false);
    expect(kept('/acme')).toBe(false);
    expect(kept('/acme/')).toBe(false);
  });

  it('keeps nothing of another origin', () => {
    expect(worker.isShellPage(new URL('https://evil.test/acme/my-issues'))).toBe(false);
  });
});

describe('a page that is opened', () => {
  it('comes from the network, and is kept with the headers it came with, the nonce policy included', async () => {
    const { fetch, cache, worker } = setup(async () => html('<html>fresh</html>', { 'Content-Security-Policy': CSP }));
    const { event, response } = fetchEvent(PAGE);
    worker.onFetch(event);
    expect(await (await response()).text()).toBe('<html>fresh</html>');
    expect(fetch).toHaveBeenCalledOnce();
    const kept = (await (await cache()).match(PAGE)) as Response;
    expect(await kept.text()).toBe('<html>fresh</html>');
    expect(kept.headers.get('content-security-policy')).toBe(CSP);
  });

  it('is the newest page whenever the network answers, never the kept one', async () => {
    let n = 0;
    const { cache, worker } = setup(async () => html(`<html>build ${++n}</html>`));
    for (let i = 0; i < 2; i++) {
      const { event, response } = fetchEvent(PAGE);
      worker.onFetch(event);
      expect(await (await response()).text()).toBe(`<html>build ${i + 1}</html>`);
    }
    expect(await ((await (await cache()).match(PAGE)) as Response).text()).toBe('<html>build 2</html>');
  });

  it('comes from the cache when the network fails, with the nonce policy it had', async () => {
    let online = true;
    const { worker } = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html('<html>shell</html>', { 'Content-Security-Policy': CSP });
    });
    const first = fetchEvent(PAGE);
    worker.onFetch(first.event);
    await first.response();

    online = false;
    const second = fetchEvent(PAGE);
    worker.onFetch(second.event);
    const offline = await second.response();
    expect(await offline.text()).toBe('<html>shell</html>');
    expect(offline.headers.get('content-security-policy')).toBe(CSP);
  });

  it('goes to the start page of the workspace when this one was never opened, and fails when none was kept', async () => {
    let online = true;
    const { worker } = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html('<html>start</html>');
    });
    const unseen = `${ORIGIN}/acme/inbox`;

    online = false;
    const none = fetchEvent(unseen);
    worker.onFetch(none.event);
    await expect(none.response()).rejects.toThrow('Failed to fetch');

    online = true;
    const start = fetchEvent(PAGE);
    worker.onFetch(start.event);
    await start.response();

    // A redirect, so the address is the start page's: never its HTML under another address.
    online = false;
    const fallback = fetchEvent(unseen);
    worker.onFetch(fallback.event);
    const redirect = await fallback.response();
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe(PAGE);

    // The redirected navigation is answered from the cache, with the page itself.
    const followed = fetchEvent(redirect.headers.get('location') as string);
    worker.onFetch(followed.event);
    expect(await (await followed.response()).text()).toBe('<html>start</html>');

    // Another workspace gets nothing of this one.
    const other = fetchEvent(`${ORIGIN}/other/inbox`);
    worker.onFetch(other.event);
    await expect(other.response()).rejects.toThrow();
  });

  it('does not redirect to itself when the start page is the one that was never kept', async () => {
    const { worker, scope } = setup(async () => {
      throw new TypeError('Failed to fetch');
    });
    const cache = await scope.caches.open(worker.cacheName);
    await cache.put(`${ORIGIN}/acme/inbox`, html());
    // `/acme/my-issues` itself, never kept: a failure, not a redirect to itself.
    const start = fetchEvent(PAGE);
    worker.onFetch(start.event);
    await expect(start.response()).rejects.toThrow('Failed to fetch');
  });

  it('is given as the server gave it when the server answers an error, and keeps nothing', async () => {
    const { worker, cache } = setup(
      async () => new Response('down', { status: 503, headers: { 'Content-Type': 'text/html' } }),
    );
    const { event, response } = fetchEvent(PAGE);
    worker.onFetch(event);
    expect((await response()).status).toBe(503);
    expect((await cache()).entries.size).toBe(0);
  });

  it('is not kept when it is a redirect, not HTML or the answer to a redirect', async () => {
    for (const answer of [
      new Response(null, { status: 307, headers: { Location: '/acme/inbox' } }),
      new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      Object.defineProperty(html(), 'redirected', { value: true }),
    ]) {
      const { worker, cache } = setup(async () => answer);
      const { event, response } = fetchEvent(PAGE);
      worker.onFetch(event);
      await response();
      expect((await cache()).entries.size).toBe(0);
    }
  });

  it('keeps the newest pages only, so the cache stays small', async () => {
    const { worker, cache } = setup(async () => html());
    for (let i = 0; i < 65; i++) {
      const { event, response } = fetchEvent(`${ORIGIN}/acme/issue/WEB-${i + 1}`);
      worker.onFetch(event);
      await response();
    }
    const urls = [...(await cache()).entries.keys()];
    expect(urls).toHaveLength(60);
    expect(urls[0]).toBe(`${ORIGIN}/acme/issue/WEB-6`);
    expect(urls.at(-1)).toBe(`${ORIGIN}/acme/issue/WEB-65`);
  });
});

describe('everything else', () => {
  it('is not answered by the worker: the API, RSC fetches, writes, other origins, pages that are not kept', async () => {
    const { worker, fetch } = setup(async () => html());
    for (const [url, init] of [
      [`${ORIGIN}/api/sync/pull`, { mode: 'cors' }],
      [`${ORIGIN}/api/auth/me`, { mode: 'cors' }],
      [`${ORIGIN}/acme/my-issues?_rsc=abc`, { mode: 'cors' }],
      [`${ORIGIN}/acme/my-issues`, { mode: 'cors', method: 'POST' }],
      [`${ORIGIN}/acme/my-issues`, { mode: 'cors' }],
      [`${ORIGIN}/_next/image?url=a`, { mode: 'no-cors' }],
      ['https://cdn.test/_next/static/a.js', { mode: 'no-cors' }],
      [`${ORIGIN}/sign-in`, { mode: 'navigate' }],
      [`${ORIGIN}/invite?token=abc`, { mode: 'navigate' }],
      [`${ORIGIN}/api/auth/verify?token=abc`, { mode: 'navigate' }],
    ] as const) {
      const { event, answered } = fetchEvent(url, init);
      worker.onFetch(event);
      expect(answered(), url).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps no answer of the API in any cache', async () => {
    const { worker, stores } = setup(async () => html('{"user":"ada"}'));
    for (const path of ['/api/auth/me', '/api/sync/pull']) {
      const { event, answered } = fetchEvent(`${ORIGIN}${path}`, { mode: 'cors' });
      worker.onFetch(event);
      expect(answered()).toBe(false);
    }
    expect([...stores.values()].flatMap((store) => [...store.entries.keys()])).toEqual([]);
  });
});

describe('the built files', () => {
  const FILE = `${ORIGIN}/_next/static/chunks/app-1a2b.js`;

  it('are kept when they are fetched, and then come from the cache without a request', async () => {
    const { worker, fetch } = setup(async () => new Response('code', { status: 200 }));
    const first = fetchEvent(FILE, { mode: 'no-cors' });
    worker.onFetch(first.event);
    expect(await (await first.response()).text()).toBe('code');
    const second = fetchEvent(FILE, { mode: 'no-cors' });
    worker.onFetch(second.event);
    expect(await (await second.response()).text()).toBe('code');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('are not kept when the server fails them', async () => {
    const { worker, cache } = setup(async () => new Response('gone', { status: 404 }));
    const { event, response } = fetchEvent(FILE, { mode: 'no-cors' });
    worker.onFetch(event);
    expect((await response()).status).toBe(404);
    expect((await cache()).entries.size).toBe(0);
  });
});

describe('what a page tells the worker', () => {
  const message = (data: unknown) => {
    const pending: Promise<unknown>[] = [];
    return { data, waitUntil: (p: Promise<unknown>) => pending.push(p), done: () => Promise.all(pending) };
  };

  it('keeps the page and the built files it names, once', async () => {
    const { worker, cache, fetch } = setup(async () => html('<html>first visit</html>'));
    const event = message({
      type: 'warm',
      url: PAGE,
      assets: [`${ORIGIN}/_next/static/chunks/a.js`, '/_next/static/media/inter.woff2'],
    });
    worker.onMessage(event);
    await event.done();
    const keys = [...(await cache()).entries.keys()];
    expect(keys).toEqual([PAGE, `${ORIGIN}/_next/static/chunks/a.js`, `${ORIGIN}/_next/static/media/inter.woff2`]);
    expect(fetch).toHaveBeenCalledOnce();

    const again = message({ type: 'warm', url: PAGE, assets: [`${ORIGIN}/_next/static/chunks/a.js`] });
    worker.onMessage(again);
    await again.done();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('keeps nothing it should not: another origin, the API, a page that is not a workspace', async () => {
    const { worker, cache, fetch } = setup(async () => html());
    const event = message({
      type: 'warm',
      url: `${ORIGIN}/invite?token=abc`,
      assets: ['https://evil.test/_next/static/a.js', '/api/auth/me', `${ORIGIN}/acme/my-issues`],
    });
    worker.onMessage(event);
    await event.done();
    expect((await cache()).entries.size).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores a message that is not one of its own', async () => {
    const { worker, stores, fetch } = setup(async () => html());
    for (const data of [
      null,
      'warm',
      { type: 'other' },
      { type: 'warm', url: PAGE },
      { type: 'warm', url: PAGE, assets: [1] },
    ]) {
      const event = message(data);
      worker.onMessage(event);
      await event.done();
    }
    expect(stores.size).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('a cache that fails', () => {
  it('keeps the old page when the new one cannot be stored', async () => {
    let online = true;
    let n = 0;
    const { worker, cache } = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html(`<html>visit ${++n}</html>`);
    });
    const first = fetchEvent(PAGE);
    worker.onFetch(first.event);
    await first.response();

    (await cache()).put = async () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    const second = fetchEvent(PAGE);
    worker.onFetch(second.event);
    expect(await (await second.response()).text()).toBe('<html>visit 2</html>');

    online = false;
    const offline = fetchEvent(PAGE);
    worker.onFetch(offline.event);
    expect(await (await offline.response()).text()).toBe('<html>visit 1</html>');
  });

  it('leaves built files and pages to the network when CacheStorage is broken', async () => {
    let online = true;
    const { worker, scope } = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response('code', { status: 200 });
    });
    const broken = async () => {
      throw new DOMException('broken', 'UnknownError');
    };
    scope.caches.open = broken;
    scope.caches.keys = broken;

    const file = fetchEvent(`${ORIGIN}/_next/static/chunks/a.js`, { mode: 'no-cors' });
    worker.onFetch(file.event);
    expect(await (await file.response()).text()).toBe('code');

    online = false;
    const page = fetchEvent(PAGE);
    worker.onFetch(page.event);
    await expect(page.response()).rejects.toThrow('Failed to fetch');
  });
});

describe('a new build', () => {
  const FILE = `${ORIGIN}/_next/static/chunks/old-1a2b.js`;

  /** What the build before this one left: a page and a file it loaded, and an older cache still. */
  async function afterDeploy(fetchImpl: () => Promise<Response>) {
    const context = setup(fetchImpl);
    const previous = fakeCache();
    await previous.put(PAGE, html('<html>old build</html>'));
    await previous.put(FILE, new Response('old code'));
    const oldest = fakeCache();
    await oldest.put(PAGE, html('<html>oldest build</html>'));
    context.stores.set('thrustq-shell-build-a', oldest);
    context.stores.set('thrustq-shell-build-0', previous);
    // Newer than the one kept, and without a page: a build nobody opened a page of.
    context.stores.set('thrustq-shell-build-b', fakeCache());
    const activate: Promise<unknown>[] = [];
    context.worker.onActivate({ waitUntil: (p) => activate.push(p) });
    await Promise.all(activate);
    return context;
  }

  const offline = async () => {
    throw new TypeError('Failed to fetch');
  };

  it('still opens offline what the build before kept, until it has a page of its own', async () => {
    const { worker, stores } = await afterDeploy(offline);
    expect([...stores.keys()]).toEqual(['thrustq-shell-build-0']);

    const page = fetchEvent(PAGE);
    worker.onFetch(page.event);
    expect(await (await page.response()).text()).toBe('<html>old build</html>');

    const file = fetchEvent(FILE, { mode: 'no-cors' });
    worker.onFetch(file.event);
    expect(await (await file.response()).text()).toBe('old code');
    // Copied over: a file both builds use must not go with the old cache.
    expect(stores.get(worker.cacheName)?.entries.has(FILE)).toBe(true);

    // A file alone is no page: the old one is still the answer.
    const again = fetchEvent(PAGE);
    worker.onFetch(again.event);
    expect(await (await again.response()).text()).toBe('<html>old build</html>');
  });

  it('answers with its own pages only once it has one', async () => {
    let online = true;
    const { worker } = await afterDeploy(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html('<html>new build</html>');
    });
    const inbox = fetchEvent(`${ORIGIN}/acme/inbox`);
    worker.onFetch(inbox.event);
    await inbox.response();

    online = false;
    const page = fetchEvent(PAGE);
    worker.onFetch(page.event);
    await expect(page.response()).rejects.toThrow('Failed to fetch');
  });

  it('takes over at once and drops the caches of earlier builds, and no other cache', async () => {
    const { worker, stores, claim, skipWaiting } = setup(async () => html());
    stores.set('thrustq-shell-build-0', fakeCache());
    stores.set('thrustq-shell-build-1', fakeCache());
    stores.set('something-else', fakeCache());

    const install: Promise<unknown>[] = [];
    worker.onInstall({ waitUntil: (p) => install.push(p) });
    await Promise.all(install);
    expect(skipWaiting).toHaveBeenCalledOnce();

    const activate: Promise<unknown>[] = [];
    worker.onActivate({ waitUntil: (p) => activate.push(p) });
    await Promise.all(activate);
    expect([...stores.keys()].sort()).toEqual(['something-else', 'thrustq-shell-build-1']);
    expect(claim).toHaveBeenCalledOnce();
  });

  it('names its cache after the build', () => {
    expect(installWorker(setup(async () => html()).scope, shellConfig('abc')).cacheName).toBe('thrustq-shell-abc');
  });

  it('registers for the four events it handles', () => {
    expect([...setup(async () => html()).listeners.keys()].sort()).toEqual(['activate', 'fetch', 'install', 'message']);
  });
});

describe('the script', () => {
  it('runs on its own, in a scope that has nothing of this file, and handles a page', async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const store = fakeCache();
    const context = vm.createContext({
      self: {
        location: { origin: ORIGIN },
        caches: { open: async () => store, keys: async () => [], delete: async () => true },
        clients: { claim: async () => {} },
        skipWaiting: async () => {},
        fetch: async () => html(),
        addEventListener: (type: string, listener: (event: unknown) => void) => handlers.set(type, listener),
      },
      URL,
      Response,
      Request,
      RegExp,
      Promise,
      JSON,
    });
    vm.runInContext(workerScript(shellConfig('abc')), context);
    expect([...handlers.keys()].sort()).toEqual(['activate', 'fetch', 'install', 'message']);

    const { event, response } = fetchEvent(PAGE);
    handlers.get('fetch')?.(event);
    expect(await (await response()).text()).toBe('<html>shell</html>');
    expect([...store.entries.keys()]).toEqual([PAGE]);
  });

  it('is a function call of the worker on the scope it runs in', () => {
    const script = workerScript(shellConfig('abc'));
    expect(script.startsWith('(function installWorker(')).toBe(true);
    expect(script).toContain('"buildId":"abc"');
    expect(script.trimEnd().endsWith(');')).toBe(true);
  });
});
