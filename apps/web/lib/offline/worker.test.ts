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

function setup(
  fetchImpl: (input: string | Request, init?: RequestInit) => Promise<Response>,
  {
    buildId = 'build-1',
    stores = new Map<string, ReturnType<typeof fakeCache>>(),
    boardChunks = [] as string[],
    workerFiles = [] as string[],
  } = {},
) {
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
    clients: { claim, matchAll: vi.fn(async () => []), openWindow: vi.fn(async () => null) },
    registration: { showNotification: vi.fn(async () => {}) },
    skipWaiting,
    fetch,
    addEventListener: (type: string, listener: (event: never) => void) => {
      listeners.set(type, listener);
    },
  } as WorkerScope;
  const worker = installWorker(scope, shellConfig(buildId, boardChunks, workerFiles));
  const cache = async () => (await scope.caches.open(worker.cacheName)) as unknown as ReturnType<typeof fakeCache>;
  return { scope, worker, stores, listeners, fetch, claim, skipWaiting, cache };
}

/** A fetch event, and the work the worker hands to `waitUntil`, awaited. */
function fetchEvent(url: string, init: { mode?: RequestMode; method?: string; destination?: string } = {}) {
  const request = new Request(url, { method: init.method ?? 'GET' });
  Object.defineProperty(request, 'mode', { value: init.mode ?? 'navigate' });
  Object.defineProperty(request, 'destination', { value: init.destination ?? '' });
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

describe('the installed app’s start, `/`', () => {
  it('is the server’s answer while it answers, and the start page kept last without a connection', async () => {
    let online = true;
    const { worker, cache } = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html('<html>start</html>');
    });

    online = false;
    const none = fetchEvent(`${ORIGIN}/`);
    worker.onFetch(none.event);
    await expect(none.response()).rejects.toThrow('Failed to fetch');

    online = true;
    for (const path of ['/first/my-issues', '/acme/my-issues', '/acme/inbox']) {
      const visit = fetchEvent(`${ORIGIN}${path}`);
      worker.onFetch(visit.event);
      await visit.response();
    }
    const root = fetchEvent(`${ORIGIN}/`);
    worker.onFetch(root.event);
    expect((await root.response()).status).toBe(200);
    // The root itself is never kept.
    expect([...(await cache()).entries.keys()]).not.toContain(`${ORIGIN}/`);

    online = false;
    const offline = fetchEvent(`${ORIGIN}/`);
    worker.onFetch(offline.event);
    const redirect = await offline.response();
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe(`${ORIGIN}/acme/my-issues`);
  });

  it('opens the workspace whose tab reported last, also after a deploy', async () => {
    let online = true;
    const stores = new Map<string, ReturnType<typeof fakeCache>>();
    const answer = async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html();
    };
    const old = setup(answer, { stores });
    for (const path of ['/beta/inbox', '/beta/my-issues', '/acme/my-issues']) {
      const visit = fetchEvent(`${ORIGIN}${path}`);
      old.worker.onFetch(visit.event);
      await visit.response();
    }

    const { worker } = setup(answer, { stores, buildId: 'build-2' });
    const pending: Promise<unknown>[] = [];
    worker.onMessage({
      data: { type: 'warm', url: `${ORIGIN}/acme/inbox`, assets: [] },
      waitUntil: (p) => pending.push(p),
    });
    await Promise.all(pending);

    online = false;
    const offline = fetchEvent(`${ORIGIN}/`);
    worker.onFetch(offline.event);
    expect((await offline.response()).headers.get('location')).toBe(`${ORIGIN}/acme/my-issues`);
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

  it('answer a web worker without an address of their own, from the network and from the cache', async () => {
    const script = () => {
      const response = new Response('code', { headers: { 'content-type': 'text/javascript' } });
      Object.defineProperty(response, 'url', { value: FILE });
      return response;
    };
    const { worker, fetch } = setup(async () => script());
    for (let load = 0; load < 2; load++) {
      const { event, response } = fetchEvent(`${FILE}#params=1`, { mode: 'same-origin', destination: 'worker' });
      worker.onFetch(event);
      const answer = await response();
      expect(answer.url).toBe('');
      expect(answer.headers.get('content-type')).toBe('text/javascript');
      expect(await answer.text()).toBe('code');
    }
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
    const { worker, cache, fetch } = setup(async (input) =>
      String(input).includes('/_next/') ? new Response('file') : html('<html>first visit</html>'),
    );
    const event = message({
      type: 'warm',
      url: PAGE,
      assets: [`${ORIGIN}/_next/static/chunks/a.js`, '/_next/static/media/inter.woff2'],
    });
    worker.onMessage(event);
    await event.done();
    const keys = [...(await cache()).entries.keys()];
    // The start page moves to the end of the order once its files are kept (`startPageLast`).
    expect(keys).toEqual([`${ORIGIN}/_next/static/chunks/a.js`, `${ORIGIN}/_next/static/media/inter.woff2`, PAGE]);
    // The page and its two files.
    expect(fetch).toHaveBeenCalledTimes(3);

    const again = message({ type: 'warm', url: PAGE, assets: [`${ORIGIN}/_next/static/chunks/a.js`] });
    worker.onMessage(again);
    await again.done();
    expect(fetch).toHaveBeenCalledTimes(3);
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

describe('a deploy', () => {
  const INBOX = `${ORIGIN}/acme/inbox`;
  const SCRIPT = '/_next/static/chunks/new-3c4d.js';

  /**
   * The first load after a deploy still goes through the old build's worker, which is told about the page too. Only
   * then does the new worker take over.
   */
  async function deploy() {
    const stores = new Map<string, ReturnType<typeof fakeCache>>();
    let build = 'old';
    let online = true;
    const server = async (input: string | Request) => {
      if (!online) throw new TypeError('Failed to fetch');
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('/_next/static/')) return new Response('code', { status: 200 });
      return html(build === 'old' ? '<html>old build</html>' : `<html><script src="${SCRIPT}"></script></html>`);
    };
    const old = setup(server, { buildId: 'build-0', stores });
    for (const url of [PAGE, INBOX]) {
      const visit = fetchEvent(url);
      old.worker.onFetch(visit.event);
      await visit.response();
    }
    build = 'new';
    const first = fetchEvent(PAGE);
    old.worker.onFetch(first.event);
    await first.response();

    const next = setup(server, { buildId: 'build-1', stores });
    const activate: Promise<unknown>[] = [];
    next.worker.onActivate({ waitUntil: (p) => activate.push(p) });
    await Promise.all(activate);
    return { ...next, goOffline: () => (online = false) };
  }

  it('serves no page of the build before offline: its code must not meet an upgraded local database', async () => {
    const { worker, goOffline } = await deploy();
    goOffline();
    for (const url of [PAGE, INBOX]) {
      const page = fetchEvent(url);
      worker.onFetch(page.event);
      await expect(page.response()).rejects.toThrow('Failed to fetch');
    }
  });

  it('opens offline once the new worker is told the page, with the files its HTML names', async () => {
    const { worker, cache, goOffline } = await deploy();
    const pending: Promise<unknown>[] = [];
    // A tab of the old build lists the old files only.
    worker.onMessage({ data: { type: 'warm', url: PAGE, assets: [] }, waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    goOffline();

    const page = fetchEvent(PAGE);
    worker.onFetch(page.event);
    expect(await (await page.response()).text()).toContain(SCRIPT);
    expect((await cache()).entries.has(`${ORIGIN}${SCRIPT}`)).toBe(true);
  });
});

describe('what opened offline before a deploy', () => {
  const OLD = 'thrustq-shell-build-0';
  const NEW_PAGE = '<html>new build</html>';
  const message = (worker: ReturnType<typeof setup>['worker']) => {
    const pending: Promise<unknown>[] = [];
    worker.onMessage({ data: { type: 'warm', url: PAGE, assets: [] }, waitUntil: (p) => pending.push(p) });
    return Promise.all(pending);
  };
  const activate = (worker: ReturnType<typeof setup>['worker']) => {
    const pending: Promise<unknown>[] = [];
    worker.onActivate({ waitUntil: (p) => pending.push(p) });
    return Promise.all(pending);
  };

  /** The old build's cache holding these addresses (in a cache of another name: what a schema reset noted). */
  async function kept(paths: string[], name = OLD) {
    const stores = new Map([[name, fakeCache()]]);
    for (const path of paths) await stores.get(name)?.put(`${ORIGIN}${path}`, html('<html>old build</html>'));
    return stores;
  }

  const newBuild = (
    stores: Map<string, ReturnType<typeof fakeCache>>,
    fetch: (input: string | Request) => Promise<Response> = async () => html(NEW_PAGE),
  ) => {
    const next = setup(fetch, { buildId: 'build-1', stores });
    const texts = async () =>
      new Map(
        await Promise.all(
          [...(await next.cache()).entries].map(
            async ([url, response]) => [url.slice(ORIGIN.length), await response.clone().text()] as const,
          ),
        ),
      );
    return { ...next, texts };
  };

  // In a browser the page's message reaches the new worker before its `activate` event: both orders must work.
  it.each(['message first', 'activation first'])(
    'is fetched again from the network once a page reports, the start pages and newest addresses (%s)',
    async (order) => {
      const paths = [
        '/beta/issue/OPS-1',
        ...Array.from({ length: 12 }, (_, i) => `/acme/issue/WEB-${i + 1}`),
        '/_next/static/chunks/old.js',
      ];
      const { worker, stores, texts, fetch } = newBuild(await kept(paths));
      if (order === 'message first') {
        await message(worker);
        await activate(worker);
      } else {
        await activate(worker);
        await message(worker);
      }
      const now = await texts();
      expect([...now.keys()].sort()).toEqual(
        [
          '/acme/my-issues',
          '/beta/my-issues',
          ...Array.from({ length: 10 }, (_, i) => `/acme/issue/WEB-${i + 3}`),
        ].sort(),
      );
      expect(new Set(now.values())).toEqual(new Set([NEW_PAGE]));
      expect(fetch).toHaveBeenCalledTimes(12);
      expect([...stores.keys()]).toEqual(['thrustq-shell-build-1']);
    },
  );

  it('is still there for a worker that was stopped before a page reported', async () => {
    const stores = await kept(['/acme/inbox']);
    await activate(newBuild(stores).worker);
    const restarted = newBuild(stores);
    await message(restarted.worker);
    expect([...(await restarted.texts()).keys()]).toContain('/acme/inbox');
  });

  it('includes the addresses a schema reset took out of the old cache', async () => {
    const { worker, stores, texts } = newBuild(await kept(['/acme/inbox'], 'thrustq-shell-dropped'));
    await message(worker);
    expect((await texts()).get('/acme/inbox')).toBe(NEW_PAGE);
    expect([...stores.keys()]).toEqual(['thrustq-shell-build-1']);
  });

  it('is asked for again at the next report when the connection dropped', async () => {
    let online = false;
    const { worker, stores, texts } = newBuild(await kept(['/acme/inbox']), async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return html(NEW_PAGE);
    });
    await message(worker);
    expect(stores.has(OLD)).toBe(true);
    online = true;
    await message(worker);
    expect((await texts()).get('/acme/inbox')).toBe(NEW_PAGE);
    expect(stores.has(OLD)).toBe(false);
  });

  it('is asked for again at the next report when the server answered with an error', async () => {
    let status = 502;
    const { worker, stores, texts } = newBuild(await kept(['/acme/inbox']), async () =>
      status === 200 ? html(NEW_PAGE) : new Response('Bad gateway', { status }),
    );
    await message(worker);
    expect(stores.has(OLD)).toBe(true);
    status = 200;
    await message(worker);
    expect((await texts()).get('/acme/inbox')).toBe(NEW_PAGE);
    expect(stores.has(OLD)).toBe(false);
  });

  const SCRIPT = '/_next/static/chunks/page-1a.js';
  const ON_DEMAND = '/_next/static/chunks/board-2b.js';
  const PAGE_WITH_SCRIPT = `<html><script src="${SCRIPT}"></script></html>`;
  const script = (body = 'code') => new Response(body, { headers: { 'Content-Type': 'application/javascript' } });

  /** A server with the page above and whatever `file` answers for its script. */
  const serving = (file: () => Response) => async (input: string | Request) =>
    String(input) === `${ORIGIN}${SCRIPT}` ? file() : html(PAGE_WITH_SCRIPT);

  /** An answer that was redirected, which a `Response` can't be made to say. */
  const redirected = () => Object.defineProperty(script(), 'redirected', { value: true });

  it.each([
    ['is missing', () => new Response('gone', { status: 404 })],
    ['is answered with a page', () => html('<html>a page</html>')],
    ['is answered after a redirect', redirected],
  ])('is asked for again when a file the page names %s, and that answer is not kept', async (_, bad) => {
    let file: () => Response = bad;
    const next = newBuild(
      await kept(['/acme/inbox']),
      serving(() => file()),
    );
    await message(next.worker);
    expect(next.stores.has(OLD)).toBe(true);
    expect((await next.cache()).entries.has(`${ORIGIN}${SCRIPT}`)).toBe(false);
    file = () => script();
    await message(next.worker);
    expect((await next.texts()).get(SCRIPT)).toBe('code');
    expect(next.stores.has(OLD)).toBe(false);
  });

  const OTHER = '/_next/static/chunks/tracker-4d.js';
  const SHARED = '/_next/static/chunks/shared-3c.js';
  // As the bundler writes its loader: a list per thing loaded on demand. The board's also needs a shared file.
  const load = (...files: string[]) =>
    `a.v(b=>Promise.all([${files.map((file) => `"${file.slice('/_next/'.length)}"`).join(',')}].map(b=>a.l(b))))`;
  const LOADERS = `${load(OTHER)};${load(SHARED, ON_DEMAND)}`;
  const BOARD = ['static/chunks/board-2b.js'];

  /** A new build whose page script lists the board and something else to load on demand. */
  const withLoaders = async (file: () => Response = () => script()) => {
    const stores = await kept(['/acme/inbox']);
    const server = serving(() => script(LOADERS));
    const next = setup(
      async (input) => (String(input).endsWith('.js') && !String(input).endsWith(SCRIPT) ? file() : server(input)),
      {
        stores,
        boardChunks: BOARD,
      },
    );
    const asked = () => next.fetch.mock.calls.map(([input]) => String(input).slice(ORIGIN.length));
    return { ...next, asked };
  };

  const report = (worker: ReturnType<typeof setup>['worker'], board?: boolean) => {
    const pending: Promise<unknown>[] = [];
    worker.onMessage({
      data: { type: 'warm', url: PAGE, assets: [], board },
      waitUntil: (p) => pending.push(p),
    });
    return Promise.all(pending);
  };

  it('brings the board, which the HTML does not name, and nothing else loaded on demand', async () => {
    const next = await withLoaders();
    await report(next.worker, true);
    expect(next.asked()).toEqual(expect.arrayContaining([SHARED, ON_DEMAND]));
    expect(next.asked()).not.toContain(OTHER);
    expect(next.stores.has(OLD)).toBe(false);
  });

  it("brings the files of the parser's web worker, on phone web too, and holds the old cache until it has them", async () => {
    const stores = await kept(['/acme/inbox']);
    const entry = '/_next/static/chunks/turbopack-worker-5e.js';
    let file = () => html('A proxy says no');
    const server = serving(() => script());
    const next = setup(async (input) => (String(input).endsWith(entry) ? file() : server(input)), {
      stores,
      workerFiles: [entry.slice('/_next/'.length)],
    });
    await report(next.worker, false);
    expect(next.stores.has(OLD)).toBe(true);
    file = () => script('parser');
    await report(next.worker, false);
    expect((await next.cache()).entries.has(`${ORIGIN}${entry}`)).toBe(true);
    expect(next.stores.has(OLD)).toBe(false);
  });

  it('brings no board for phone web, which has none', async () => {
    const next = await withLoaders();
    await report(next.worker, false);
    expect(next.asked()).not.toContain(ON_DEMAND);
    expect(next.asked()).not.toContain(SHARED);
    expect(next.stores.has(OLD)).toBe(false);
  });

  it('asks for the board again when the answer was not the file, and keeps no such answer', async () => {
    let file = () => html('<html>a page</html>');
    const next = await withLoaders(() => file());
    await report(next.worker, true);
    expect(next.stores.has(OLD)).toBe(true);
    expect((await next.cache()).entries.has(`${ORIGIN}${ON_DEMAND}`)).toBe(false);
    file = () => script('board');
    await report(next.worker, true);
    expect((await next.cache()).entries.has(`${ORIGIN}${ON_DEMAND}`)).toBe(true);
    expect(next.stores.has(OLD)).toBe(false);
  });

  it('does not hold on to the old caches for a file there is no room to store', async () => {
    const next = newBuild(
      await kept(['/acme/inbox']),
      serving(() => script()),
    );
    const cache = await next.cache();
    const put = cache.put;
    cache.put = async (request, response) => {
      if (String(request).includes('/_next/static/')) throw new DOMException('Full', 'QuotaExceededError');
      await put(request, response);
    };
    await message(next.worker);
    expect(next.stores.has(OLD)).toBe(false);
  });

  it('keeps one old cache however many deploys follow a failure, and loses no address', async () => {
    let file: () => Response = () => new Response('gone', { status: 404 });
    const stores = await kept(['/acme/inbox', '/acme/issue/WEB-1']);
    const builds = ['build-1', 'build-2', 'build-3', 'build-4'];
    for (const buildId of builds) {
      await message(
        setup(
          serving(() => file()),
          { buildId, stores },
        ).worker,
      );
      const old = [...stores.keys()].filter((name) => name !== 'thrustq-shell-dropped');
      expect(old.length, buildId).toBeLessThanOrEqual(2);
    }
    expect([...stores.keys()].sort()).toEqual([
      'thrustq-shell-build-3',
      'thrustq-shell-build-4',
      'thrustq-shell-dropped',
    ]);
    file = () => script();
    const last = setup(
      serving(() => file()),
      { buildId: 'build-5', stores },
    );
    await message(last.worker);
    expect([...stores.keys()]).toEqual(['thrustq-shell-build-5']);
    const addresses = [...(await last.cache()).entries.keys()];
    expect(addresses).toContain(`${ORIGIN}/acme/inbox`);
    expect(addresses).toContain(`${ORIGIN}/acme/issue/WEB-1`);
  });

  it('gives up on an address that fails report after report for a day, and drops the old caches', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { worker, stores } = newBuild(await kept(['/acme/inbox']), async () => new Response('no', { status: 500 }));
      for (let round = 0; round < 8; round++) await message(worker);
      expect(stores.has(OLD), 'many reports in a short time').toBe(true);
      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
      await message(worker);
      expect(stores.has(OLD)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not fetched a second time, and not at all when nothing was kept', async () => {
    const { worker, fetch } = newBuild(await kept(['/acme/inbox']));
    await message(worker);
    const calls = fetch.mock.calls.length;
    await message(worker);
    expect(fetch).toHaveBeenCalledTimes(calls);
    const fresh = newBuild(await kept([]));
    await message(fresh.worker);
    expect(fresh.fetch).toHaveBeenCalledOnce();
  });

  it('is left alone after a sign-out deleted the shell', async () => {
    const stores = await kept(['/acme/inbox']);
    const { worker, fetch } = newBuild(stores, async () => {
      // Signed out while the first page is on its way.
      stores.clear();
      return html(NEW_PAGE);
    });
    await message(worker);
    expect(fetch).toHaveBeenCalledOnce();
    expect([...stores.values()].flatMap((store) => [...store.entries])).toEqual([]);
  });
});

describe('a new build', () => {
  it('takes over at once, and drops the caches of earlier builds and no other once a page reports', async () => {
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
    expect(claim).toHaveBeenCalledOnce();

    const warm: Promise<unknown>[] = [];
    worker.onMessage({ data: { type: 'warm', url: PAGE, assets: [] }, waitUntil: (p) => warm.push(p) });
    await Promise.all(warm);
    expect([...stores.keys()].sort()).toEqual(['something-else', 'thrustq-shell-build-1']);
  });

  it('names its cache after the build', () => {
    expect(installWorker(setup(async () => html()).scope, shellConfig('abc')).cacheName).toBe('thrustq-shell-abc');
  });

  it('registers for the six events it handles', () => {
    expect([...setup(async () => html()).listeners.keys()].sort()).toEqual([
      'activate',
      'fetch',
      'install',
      'message',
      'notificationclick',
      'push',
    ]);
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
    expect([...handlers.keys()].sort()).toEqual([
      'activate',
      'fetch',
      'install',
      'message',
      'notificationclick',
      'push',
    ]);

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

describe('web push (#704)', () => {
  const waited = () => {
    const pending: Promise<unknown>[] = [];
    return { waitUntil: (promise: Promise<unknown>) => void pending.push(promise), done: () => Promise.all(pending) };
  };

  async function push(data: { json(): unknown } | null) {
    const { scope, worker } = setup(async () => html());
    const { waitUntil, done } = waited();
    worker.onPush({ data, waitUntil });
    await done();
    return vi.mocked(scope.registration.showNotification).mock.calls;
  }

  it('shows what the server sent', async () => {
    const message = { title: 'WEB-1 A bug', body: 'Ana commented', url: '/acme/issue/WEB-1', tag: 'thrustq-1' };
    expect(await push({ json: () => message })).toEqual([
      [
        'WEB-1 A bug',
        {
          body: 'Ana commented',
          tag: 'thrustq-1',
          renotify: true,
          icon: '/icon-192.png',
          data: { url: '/acme/issue/WEB-1' },
        },
      ],
    ]);
  });

  it('shows something for a push it cannot read', async () => {
    const unreadable = {
      json: () => {
        throw new SyntaxError('not JSON');
      },
    };
    expect((await push(unreadable))[0]?.[0]).toBe('Thrustq');
    expect((await push(null))[0]?.[0]).toBe('Thrustq');
  });

  async function click(url: unknown, open: string[] = []) {
    const { scope, worker } = setup(async () => html());
    const focus = vi.fn(async () => {});
    vi.mocked(scope.clients.matchAll).mockResolvedValue(open.map((href) => ({ url: href, focus })));
    const close = vi.fn();
    const { waitUntil, done } = waited();
    worker.onNotificationClick({ notification: { data: { url }, close }, waitUntil });
    await done();
    expect(close).toHaveBeenCalled();
    return { opened: vi.mocked(scope.clients.openWindow).mock.calls.flat(), focus };
  }

  it('brings forward the window that shows the place, and opens one otherwise', async () => {
    const there = await click('/acme/inbox', [`${ORIGIN}/acme/inbox`]);
    expect(there.focus).toHaveBeenCalled();
    expect(there.opened).toEqual([]);
    const elsewhere = await click('/acme/inbox', [`${ORIGIN}/acme/my-issues`]);
    expect(elsewhere.focus).not.toHaveBeenCalled();
    expect(elsewhere.opened).toEqual([`${ORIGIN}/acme/inbox`]);
  });

  it('never leaves the app, whatever a message holds', async () => {
    for (const url of ['https://evil.test/x', '//evil.test/x', 'javascript:alert(1)', 7]) {
      expect((await click(url)).opened, String(url)).toEqual([`${ORIGIN}/`]);
    }
  });
});
