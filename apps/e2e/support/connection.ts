import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * The browser says it has no connection (`navigator.onLine` is false, the `offline` event fires), and every request
 * fails: a person on a plane or in a lift (F17). A page that is not kept by the shell worker (`expectShellKept`,
 * #457) cannot be loaded meanwhile; a test that must load one uses `blockSync` instead.
 */
export async function goOffline(context: BrowserContext): Promise<void> {
  await context.setOffline(true);
}

/** The connection is back: the browser fires `online`, and the sync loop runs a round at once. */
export async function goOnline(context: BrowserContext): Promise<void> {
  await context.setOffline(false);
}

/**
 * A flaky connection: the page and its files load, but every request of the sync protocol fails. The browser still
 * says it is online, so the app is in its "could not reach the server" state and keeps its changes in the queue.
 * Answers the function that ends it. Works for every page of the context, also ones opened later.
 */
export async function blockSync(context: BrowserContext): Promise<() => Promise<void>> {
  const pattern = '**/api/sync/**';
  await context.route(pattern, (route) => route.abort('connectionfailed'));
  return () => context.unroute(pattern);
}

/** The sync line of the sidebar (`data-sync-state`: `idle`, `syncing`, `offline` or `error`). */
export const syncState = (page: Page) => page.getByRole('navigation', { name: 'Sidebar' }).locator('[data-sync-state]');

/**
 * Waits until a page that has just loaded takes changes: until the session is confirmed it shows the copy kept on the
 * device and takes none (sync-protocol.md, decision 34). The sidebar shows when it does: creating a project needs that
 * (and a connection), and its button is disabled until then. Call it after a full load, before pressing something that
 * changes data.
 */
export async function expectReadyForChanges(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Create project in Acme Rockets' })).toBeEnabled();
}

/**
 * Waits until nothing waits to be sent and the copy is up to date: the sidebar shows neither line. It shows neither
 * before sync has started either, so on a page just loaded first wait for what only a started sync gives: data that a
 * pull brought, or `expectReadyForChanges`.
 */
export async function expectSynced(page: Page): Promise<void> {
  await expect(syncState(page)).toHaveAttribute('data-sync-state', 'idle');
}

/**
 * Waits until `count` changes that the server has not applied are stored in the queue on this device. A change shows on
 * the page at once and is written to IndexedDB after that. A reload or a closed tab in between keeps it (#566, see
 * `holdQueueWrites`), but call this first where the test is about what is in the queue.
 */
export async function expectQueued(page: Page, count: number): Promise<void> {
  await expect.poll(() => page.evaluate(countUnsent)).toBe(count);
}

/**
 * Keeps the app's queue writes waiting until the page goes, as a long pull does for a while: a transaction of our own
 * over the queue that never ends. A change made now shows on the page and is not in IndexedDB.
 */
export async function holdQueueWrites(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!db.objectStoreNames.contains('queue')) continue;
      const queue = db.transaction('queue', 'readwrite').objectStore('queue');
      const spin = () => {
        queue.count().onsuccess = spin;
      };
      spin();
    }
  });
}

async function countUnsent(): Promise<number> {
  const done = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  let unsent = 0;
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await done(indexedDB.open(name));
    if (db.objectStoreNames.contains('queue')) {
      const entries: { state: string }[] = await done(db.transaction('queue').objectStore('queue').getAll());
      unsent += entries.filter((entry) => entry.state !== 'applied').length;
    }
    db.close();
  }
  return unsent;
}
