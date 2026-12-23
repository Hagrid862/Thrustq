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
  // Of the addresses a replaced build had kept, how many of the newest are fetched again, start pages aside.
  const maxKeptAgain = 10;
  // A fetch that keeps failing is given up after this many reports, over at least this long: the old caches go then.
  const maxFailedRounds = 5;
  const retryForMs = 24 * 60 * 60 * 1000;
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

  /** The start page of the workspace of an address. */
  const startPageOf = (url: URL) => `${url.origin}/${url.pathname.split('/')[1]}/my-issues`;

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

  /** The kept answer to a navigation the network failed, when there is one. */
  async function keptPage(url: URL): Promise<Response | undefined> {
    // This build's cache only: an old page runs old code against a local database a new build may have upgraded.
    const cache = await scope.caches.open(cacheName);
    const kept = await cache.match(url.href, { ignoreVary: true });
    if (kept) return kept;
    // A page that was never opened: go to the start page of the same workspace, if that was kept. A redirect, not the
    // start page's HTML under this address: the app does not route on from a page served for another address, it
    // would show My issues under the wrong URL. The redirected navigation is answered from the cache, right above.
    const startUrl = startPageOf(url);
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

  /** The built files have a hash in their name: a kept one is always the right one. */
  async function asset(event: FetchEvent): Promise<Response> {
    // The cache is only a help: when CacheStorage fails, the file comes from the network as without a worker.
    const cache = await scope.caches.open(cacheName).catch(() => undefined);
    const kept = await cache?.match(event.request, { ignoreVary: true }).catch(() => undefined);
    if (kept) return kept;
    const response = await scope.fetch(event.request);
    if (cache && response.status === 200) {
      event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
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

  /**
   * The built files the HTML of a page names. After a deploy the tab that reports may still run the old build, whose
   * list says nothing about the new page.
   */
  const assetsNamedBy = (html: string) =>
    [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((match) =>
      String(match[1]).replaceAll('&amp;', '&'),
    );

  /**
   * The built files a script fetches when it needs them (the board's code): the bundler's loader names them as
   * `"static/chunks/…"`. A page's HTML does not.
   */
  const filesLoadedBy = (script: string) =>
    [...script.matchAll(/["'](static\/chunks\/[^"'\\\s?#]+\.(?:js|css))["']/g)].map((match) => `/_next/${match[1]}`);

  /** Keeps one built file, unless it is kept already. `false` when it could not be fetched or stored. */
  async function keepFile(cache: WorkerCache, name: string): Promise<boolean> {
    const url = new URL(name, scope.location.origin);
    if (!isStaticAsset(url) || (await cache.match(url.href, { ignoreVary: true }))) return true;
    return cache.add(url.href).then(
      () => true,
      () => false,
    );
  }

  /**
   * Keeps a page, unless it is kept already, the built files its HTML names, what those load on demand, and the files
   * given. `false` when the server failed (a `5xx`) instead of answering for the page, or a file the page needs could
   * not be kept. The files given don't count: a tab of an older build lists files the server may no longer have.
   */
  async function keep(cache: WorkerCache, pageUrl: URL, assets: string[]): Promise<boolean> {
    let complete = true;
    const named: string[] = [];
    if (isShellPage(pageUrl)) {
      const kept = await cache.match(pageUrl.href, { ignoreVary: true });
      if (kept) named.push(...assetsNamedBy(await kept.text()));
      else {
        const response = await scope.fetch(pageUrl.href, {
          credentials: 'same-origin',
          headers: { Accept: 'text/html' },
        });
        complete = response.status < 500;
        // Not after a sign-out deleted the shell while the page was on its way.
        if (isCacheablePage(response) && (await scope.caches.keys()).includes(cacheName)) {
          named.push(...assetsNamedBy(await response.clone().text()));
          await keepPage(pageUrl.href, response);
        }
      }
    }
    for (const name of assets) await keepFile(cache, name);
    for (const name of named) {
      if (!(await keepFile(cache, name))) complete = false;
      if (!name.endsWith('.js')) continue;
      const script = await cache.match(new URL(name, scope.location.origin).href, { ignoreVary: true });
      for (const later of script ? filesLoadedBy(await script.text()) : []) {
        if (!(await keepFile(cache, later))) complete = false;
      }
    }
    return complete;
  }

  /**
   * Counts a round in which something could not be fetched. `true` once there were enough of them over long enough. The
   * count is noted in this build's cache, under an address that is no page's.
   */
  async function givesUp(cache: WorkerCache): Promise<boolean> {
    const note = `${scope.location.origin}/__shell-retries`;
    const noted = (await cache
      .match(note)
      .then((response) => response?.json())
      .catch(() => undefined)) as { since: number; rounds: number } | undefined;
    const since = noted?.since ?? Date.now();
    const rounds = (noted?.rounds ?? 0) + 1;
    if (rounds >= maxFailedRounds && Date.now() - since >= retryForMs) return true;
    await cache.put(note, new Response(JSON.stringify({ since, rounds }))).catch(() => {});
    return false;
  }

  /**
   * What opened offline before a deploy opens again: the start page of each workspace that had a page kept by another
   * build, then the newest of those pages, fetched from the network so they are this build's. The other caches are the
   * list (their addresses only, never what was kept), so it does not matter whether the page reports before or after
   * this worker activates, or whether the worker was stopped in between. They are deleted once every address was
   * fetched with its files; after a failed request or a server error they stay for the next report, but not for ever.
   */
  async function keepAgain(cache: WorkerCache) {
    const names = (await scope.caches.keys()).filter((name) => name.startsWith(prefix) && name !== cacheName);
    if (names.length === 0) return;
    const pages: string[] = [];
    for (const name of names) {
      try {
        const keys = await (await scope.caches.open(name)).keys();
        pages.push(...keys.map((key) => key.url).filter((url) => isShellPage(new URL(url))));
      } catch {
        // A cache that can't be read is deleted all the same.
      }
    }
    const startPages = pages.map((url) => startPageOf(new URL(url)));
    let failed = false;
    for (const address of new Set([...startPages, ...pages.slice(-maxKeptAgain).reverse()])) {
      // A sign-out deletes the caches: nothing is kept after it.
      if (!(await scope.caches.keys()).includes(cacheName)) return;
      if (!(await keep(cache, new URL(address), []).catch(() => false))) failed = true;
    }
    if (!failed || (await givesUp(cache))) await Promise.all(names.map((name) => scope.caches.delete(name)));
  }

  async function warm(message: WarmMessage) {
    const cache = await scope.caches.open(cacheName);
    await keep(cache, new URL(message.url, scope.location.origin), [...message.assets]);
    await keepAgain(cache);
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

  // A new worker takes over at once: its network-first pages are the same as the old one's, and its cache is the new build's.
  function onInstall(event: WorkerEvent) {
    event.waitUntil(scope.skipWaiting());
  }

  // The caches of earlier builds are not read for an answer (`keptPage`, `asset`); `keepAgain` deletes them.
  function onActivate(event: WorkerEvent) {
    event.waitUntil(scope.clients.claim());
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
