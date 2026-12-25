/**
 * The page's side of the shell worker (#457, docs/guides/offline-shell.md): register it, tell it what this page
 * loaded, and delete what it kept. Nothing here throws: a browser without service workers, or a blocked one, is an app
 * that still works online.
 */
import { isNoBoard } from '../use-phone';
import type { WarmMessage } from './worker';

/** The caches of the shell worker start with this (`worker.ts`); sign-out deletes every one of them (`removeShell`). */
export const SHELL_CACHE_PREFIX = 'thrustq-shell-';

type RegisterOptions = {
  /** For tests. Defaults to `production`: development has hot reloading, which a kept page would fight. */
  enabled?: boolean;
  container?: Pick<ServiceWorkerContainer, 'register' | 'ready' | 'controller' | 'oncontrollerchange'> | null;
  /** For tests. The page's address and what it loaded so far. */
  page?: () => { url: string; resources: readonly string[] };
  /** For tests. Calls back with the files that finish loading from now on without a worker having seen them. */
  watch?: (onFiles: (names: readonly string[]) => void) => void;
  /** For tests. Whether this browser has the board (phone web has none, so the worker fetches none). */
  board?: () => boolean;
};

/** The built files this page loaded: the worker keeps them, so the page opens without the network. */
export function warmMessage(url: string, resources: readonly string[], origin: string, board = true): WarmMessage {
  const assets = resources.filter((name) => {
    try {
      const resource = new URL(name, origin);
      return resource.origin === origin && resource.pathname.startsWith('/_next/static/');
    } catch {
      return false;
    }
  });
  return { type: 'warm', url, assets: [...new Set(assets)], board };
}

/** Built files the page's own list doesn't hold, such as what a web worker of it loaded. */
const otherFiles = new Set<string>();
let tellOtherFiles: ((names: readonly string[]) => void) | undefined;

/** Has the shell worker keep these too: now, if it was told about this page already, else together with the page. */
export function keepFiles(names: readonly string[]) {
  for (const name of names) otherFiles.add(name);
  tellOtherFiles?.(names);
}

const browserPage = () => ({
  url: window.location.href,
  resources: performance.getEntriesByType('resource').map((entry) => entry.name),
});

/** What finishes loading from now on. `workerStart` is `0` on a file no worker answered for. */
function browserWatch(onFiles: (names: readonly string[]) => void) {
  if (typeof PerformanceObserver !== 'function') return;
  new PerformanceObserver((list) => {
    const unseen = (list.getEntries() as PerformanceResourceTiming[]).filter((entry) => !entry.workerStart);
    onFiles(unseen.map((entry) => entry.name));
  }).observe({ type: 'resource' });
}

function browserContainer(): ServiceWorkerContainer | null {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null;
}

/**
 * Registers the worker, and once it is active tells it this page, so the first visit is kept too (a worker does not
 * see the files its own first page loaded). A later worker that takes this tab over is told the same: the cache of a
 * new build starts empty. Call it for someone whose session is confirmed: the shell is for the signed-in.
 * Returns whether it started.
 */
export async function registerShellWorker({
  enabled = process.env.NODE_ENV === 'production',
  container = browserContainer(),
  page = browserPage,
  watch = browserWatch,
  board = () => typeof window === 'undefined' || !isNoBoard(),
}: RegisterOptions = {}): Promise<boolean> {
  if (!enabled || !container) return false;
  let told: ServiceWorker | null = null;
  let watching = false;
  // A file still on its way when the worker was told (the board's code, fetched on demand) is in neither the list it got
  // nor what it sees later, so the worker is told as it arrives. The files only: `/` is no page it keeps.
  const tellLate = (origin: string) => (names: readonly string[]) => {
    const message = warmMessage(`${origin}/`, names, origin, board());
    if (message.assets.length > 0) told?.postMessage(message);
  };
  const tell = (worker: ServiceWorker | null) => {
    if (!worker || worker === told) return;
    told = worker;
    const { url, resources } = page();
    const { origin } = new URL(url);
    worker.postMessage(warmMessage(url, [...resources, ...otherFiles], origin, board()));
    tellOtherFiles = tellLate(origin);
    if (!watching) {
      watching = true;
      watch(tellLate(origin));
    }
  };
  try {
    // Set before registering, which is what may bring a new worker.
    container.oncontrollerchange = () => tell(container.controller);
    // `updateViaCache: 'none'`: the browser asks the server for the script on every check, so a new deploy is seen.
    await container.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    tell((await container.ready).active);
    return true;
  } catch {
    return false;
  }
}

type PageCaches = {
  keys(): Promise<string[]>;
  open(name: string): Promise<Pick<Cache, 'keys' | 'put' | 'delete'>>;
};

/** Where `dropOtherPages` notes the addresses it took out: empty answers no worker serves. */
const DROPPED_CACHE = `${SHELL_CACHE_PREFIX}dropped`;

const withoutHash = (url: string) => url.split('#')[0];

/**
 * Takes every kept page but this one out of the shell's caches. Call it when the local database was just reset for
 * another schema or protocol: a page kept before runs the code of before, and opened without a connection (the new
 * build's worker may not be installed yet) it would reset the database again, leaving nothing to show. The built files
 * stay, and the addresses are noted, so that the new build's worker fetches those pages again (`worker.ts`). Never
 * rejects, and does nothing where there are no caches.
 */
export async function dropOtherPages(
  url: string | undefined = globalThis.location?.href,
  storage: PageCaches | undefined = globalThis.caches,
): Promise<void> {
  if (!storage || url === undefined) return;
  try {
    for (const name of await storage.keys()) {
      if (!name.startsWith(SHELL_CACHE_PREFIX) || name === DROPPED_CACHE) continue;
      const cache = await storage.open(name);
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.startsWith('/_next/static/')) continue;
        if (withoutHash(request.url) === withoutHash(url)) continue;
        // Noted if it can be, taken out either way.
        await storage
          .open(DROPPED_CACHE)
          .then((dropped) => dropped.put(request.url, new Response(null)))
          .catch(() => {});
        await cache.delete(request);
      }
    }
  } catch {
    // Storage blocked: the worker could not have kept anything either.
  }
}

type Storage = Pick<CacheStorage, 'keys' | 'delete'>;
type Registration = Pick<ServiceWorkerRegistration, 'active' | 'unregister'> &
  Partial<Pick<ServiceWorkerRegistration, 'pushManager'>>;
type Registrations = {
  getRegistrations(): Promise<readonly Registration[]>;
};

/**
 * Takes the shell out of this browser: unregisters the worker and deletes every cache it made. Sign-out calls it with
 * the local copy (ADR 0002 point 3). The worker goes first and the caches after it, because a worker that still
 * controls the next page (the sign-in screen) would keep its built files again. The next sign-in registers it anew.
 * The browser's push subscription (#704) goes first: nothing of this person's is to arrive here any more.
 * Resolves when it is done; never rejects, and does nothing where there are no workers or caches (jsdom, an old browser).
 */
export async function removeShell(
  storage: Storage | undefined = globalThis.caches,
  container: Registrations | null = browserContainer(),
) {
  try {
    const registrations = (await container?.getRegistrations()) ?? [];
    const ours = registrations.filter((registration) => {
      try {
        return new URL(registration.active?.scriptURL ?? '').pathname === '/sw.js';
      } catch {
        return false;
      }
    });
    await Promise.all(
      ours.map(async (registration) => {
        await registration.pushManager
          ?.getSubscription()
          .then((subscription) => subscription?.unsubscribe())
          .catch(() => {});
        await registration.unregister();
      }),
    );
  } catch {
    // Blocked: the worker is gone with the caches below, or it never was.
  }
  if (!storage) return;
  try {
    const names = await storage.keys();
    await Promise.all(names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX)).map((name) => storage.delete(name)));
  } catch {
    // Storage blocked: the worker could not have kept anything either.
  }
}
