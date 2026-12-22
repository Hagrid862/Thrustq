/**
 * The service worker of the app shell (#457, docs/guides/offline-shell.md). One function, `installWorker`, so that
 * `app/sw.js/route.ts` can serve it as a script (`workerScript`) and the tests can run it against a fake scope.
 *
 * **It must stay self-contained**: the script is the function's source text, so it may not use an import, a constant
 * or a helper from this file. `worker.test.ts` runs the script in an empty context to keep it so. The types below are
 * the part of the worker's `lib` this file uses; the project has the `dom` lib, which the worker's one conflicts with.
 */

export type ShellConfig = {
  /** The build this worker belongs to (`.next/BUILD_ID`). It names the cache, so a new deploy has a new cache. */
  buildId: string;
  /** `WORKSPACE_SLUG_PATTERN.source`: the first segment of a page that is cached must match it... */
  slugPattern: string;
  /** ...and not be one of these: the pages of the app that are not a workspace (sign-in, an invitation, ...). */
  notWorkspaces: readonly string[];
};

type WorkerCache = {
  match(request: string | Request, options?: { ignoreVary?: boolean }): Promise<Response | undefined>;
  put(request: string | Request, response: Response): Promise<void>;
  add(request: string): Promise<void>;
  delete(request: string | Request): Promise<boolean>;
  keys(): Promise<readonly Request[]>;
};

type WorkerEvent = { waitUntil(promise: Promise<unknown>): void };
type FetchEvent = WorkerEvent & { request: Request; respondWith(response: Promise<Response> | Response): void };
type MessageEvent = WorkerEvent & { data: unknown };

/** What the worker uses of `ServiceWorkerGlobalScope`. */
export type WorkerScope = {
  location: { origin: string };
  caches: {
    open(name: string): Promise<WorkerCache>;
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
  };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
  addEventListener(type: 'install' | 'activate', listener: (event: WorkerEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

/** A page tells the worker what it has loaded, so a first visit is cached too (`warmMessage`). */
export type WarmMessage = { type: 'warm'; url: string; assets: string[] };

/** What a test (and nothing else) gets back: the handlers, to call without an event system. */
export type InstalledWorker = {
  cacheName: string;
  isShellPage(url: URL): boolean;
  onInstall(event: WorkerEvent): void;
  onActivate(event: WorkerEvent): void;
  onFetch(event: FetchEvent): void;
  onMessage(event: MessageEvent): void;
};

export function installWorker(scope: WorkerScope, config: ShellConfig): InstalledWorker {
  const prefix = 'thrustq-shell-';
  const cacheName = `${prefix}${config.buildId}`;
  // The pages of one person's workspaces: a few per workspace in daily use. Beyond this the oldest go.
  const maxPages = 60;
  const staticPrefix = '/_next/static/';
  const slugPattern = new RegExp(config.slugPattern);

  const sameOrigin = (url: URL) => url.origin === scope.location.origin;

  /**
   * A page of a workspace: `/{slug}/...` with a second segment. Not `/{slug}` (it redirects), not the start page, not
   * sign-in, an invitation or an unsubscribe link: their addresses can carry a token, and the cache must not keep it.
   */
  function isShellPage(url: URL): boolean {
    if (!sameOrigin(url)) return false;
    const [slug, second] = url.pathname.split('/').slice(1);
    return Boolean(slug && second && slugPattern.test(slug) && !config.notWorkspaces.includes(slug));
  }

  const isStaticAsset = (url: URL) => sameOrigin(url) && url.pathname.startsWith(staticPrefix);

  /** A page worth keeping: the server's own answer, `200`, HTML, no redirect on the way. */
  const isCacheablePage = (response: Response) =>
    response.status === 200 &&
    !response.redirected &&
    (response.headers.get('content-type') ?? '').startsWith('text/html');

  /** Keeps `maxPages` pages: the cache lists its keys in the order they were added. */
  async function trim(cache: WorkerCache) {
    const keys = await cache.keys();
    const pages = keys.filter((key) => !isStaticAsset(new URL(key.url)));
    await Promise.all(pages.slice(0, Math.max(0, pages.length - maxPages)).map((key) => cache.delete(key)));
  }

  async function keepPage(url: string, response: Response) {
    const cache = await scope.caches.open(cacheName);
    // `put` replaces the kept page and moves it to the end of the cache's order. No delete before it: a `put` that
    // fails (a full disk) must leave the old page.
    await cache.put(url, response);
    await trim(cache);
  }

  const holdsPage = async (cache: WorkerCache) => (await cache.keys()).some((key) => !isStaticAsset(new URL(key.url)));

  /** The caches of earlier builds, the newest first: the browser lists caches in the order they were made. */
  const olderCaches = async () =>
    (await scope.caches.keys()).filter((name) => name.startsWith(prefix) && name !== cacheName).reverse();

  /**
   * Where kept pages are read from: this build's cache, or while that one has no page yet (the connection dropped
   * right after a deploy) the earlier build's. Never both: an old page runs old code against the local database,
   * which the new build may have upgraded.
   */
  async function pageCache(): Promise<WorkerCache> {
    const current = await scope.caches.open(cacheName);
    if (await holdsPage(current)) return current;
    const [previous] = await olderCaches();
    return previous ? scope.caches.open(previous) : current;
  }

  /** The kept answer to a navigation the network failed, when there is one. */
  async function keptPage(url: URL): Promise<Response | undefined> {
    const cache = await pageCache();
    const kept = await cache.match(url.href, { ignoreVary: true });
    if (kept) return kept;
    // A page that was never opened: go to the start page of the same workspace, if that was kept. A redirect, not the
    // start page's HTML under this address: the app does not route on from a page served for another address, it
    // would show My issues under the wrong URL. The redirected navigation is answered from the cache, right above.
    const startUrl = `${url.origin}/${url.pathname.split('/')[1]}/my-issues`;
    if (await cache.match(startUrl, { ignoreVary: true })) return Response.redirect(startUrl, 302);
    return undefined;
  }

  /**
   * Network first, the cache when the network fails. So a load that reaches the server always gets that server's page
   * (a new deploy, a new nonce), and `upgrade_required` reloads to the new build, never to a kept page. The page is
   * kept with the headers it came with: its `Content-Security-Policy` names the nonce its scripts carry.
   */
  async function page(event: FetchEvent, url: URL): Promise<Response> {
    const { request } = event;
    try {
      const response = await scope.fetch(request);
      if (isCacheablePage(response)) event.waitUntil(keepPage(url.href, response.clone()).catch(() => {}));
      return response;
    } catch (error) {
      // A broken CacheStorage answers as if nothing was kept: the browser shows the network error.
      const kept = await keptPage(url).catch(() => undefined);
      if (kept) return kept;
      throw error;
    }
  }

  /** A built file from any build's cache; one an earlier build kept is copied over, before that cache goes. */
  async function keptAsset(event: FetchEvent): Promise<Response | undefined> {
    const { request } = event;
    const current = await scope.caches.open(cacheName);
    const here = await current.match(request, { ignoreVary: true });
    if (here) return here;
    for (const name of await olderCaches()) {
      const found = await (await scope.caches.open(name)).match(request, { ignoreVary: true });
      if (found) {
        event.waitUntil(current.put(request, found.clone()).catch(() => {}));
        return found;
      }
    }
    return undefined;
  }

  /**
   * The built files have a hash in their name: a kept one is always the right one. The cache is only a help: when
   * CacheStorage fails, the file comes from the network as without a worker.
   */
  async function asset(event: FetchEvent): Promise<Response> {
    const kept = await keptAsset(event).catch(() => undefined);
    if (kept) return kept;
    const response = await scope.fetch(event.request);
    if (response.status === 200) {
      const copy = response.clone();
      event.waitUntil(
        scope.caches
          .open(cacheName)
          .then((cache) => cache.put(event.request, copy))
          .catch(() => {}),
      );
    }
    return response;
  }

  function onFetch(event: FetchEvent) {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    // Everything else, the API above all, is not answered here: the browser asks the network as if there was no worker.
    if (request.mode === 'navigate') {
      if (isShellPage(url)) event.respondWith(page(event, url));
    } else if (isStaticAsset(url)) {
      event.respondWith(asset(event));
    }
  }

  async function warm(message: WarmMessage) {
    const cache = await scope.caches.open(cacheName);
    const pageUrl = new URL(message.url, scope.location.origin);
    if (isShellPage(pageUrl) && !(await cache.match(pageUrl.href, { ignoreVary: true }))) {
      const response = await scope.fetch(pageUrl.href, {
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
      });
      if (isCacheablePage(response)) await keepPage(pageUrl.href, response);
    }
    for (const name of message.assets) {
      const url = new URL(name, scope.location.origin);
      if (isStaticAsset(url) && !(await cache.match(url.href, { ignoreVary: true }))) {
        await cache.add(url.href).catch(() => {});
      }
    }
  }

  function isWarmMessage(data: unknown): data is WarmMessage {
    if (typeof data !== 'object' || data === null) return false;
    const { type, url, assets } = data as Record<string, unknown>;
    return (
      type === 'warm' && typeof url === 'string' && Array.isArray(assets) && assets.every((a) => typeof a === 'string')
    );
  }

  function onMessage(event: MessageEvent) {
    if (isWarmMessage(event.data)) event.waitUntil(warm(event.data).catch(() => {}));
  }

  /**
   * The caches of earlier builds go, all but the newest one with a page: the new cache is empty, and offline that one
   * still opens the app (`pageCache`). The next build's worker drops it.
   */
  async function dropOldCaches() {
    let keep: string | undefined;
    for (const name of await olderCaches()) {
      if (await holdsPage(await scope.caches.open(name))) {
        keep = name;
        break;
      }
    }
    await Promise.all((await olderCaches()).filter((name) => name !== keep).map((n) => scope.caches.delete(n)));
  }

  // A new worker takes over at once: its network-first pages are the same as the old one's, and its cache is the new build's.
  function onInstall(event: WorkerEvent) {
    event.waitUntil(scope.skipWaiting());
  }

  function onActivate(event: WorkerEvent) {
    event.waitUntil(
      dropOldCaches()
        .catch(() => {})
        .then(() => scope.clients.claim()),
    );
  }

  scope.addEventListener('install', onInstall);
  scope.addEventListener('activate', onActivate);
  scope.addEventListener('fetch', onFetch);
  scope.addEventListener('message', onMessage);
  return { cacheName, isShellPage, onInstall, onActivate, onFetch, onMessage };
}

/** The text of the worker file: `installWorker` run on the worker's own scope. */
export function workerScript(config: ShellConfig): string {
  return `(${installWorker.toString()})(self, ${JSON.stringify(config)});\n`;
}
