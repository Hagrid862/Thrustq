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

/** Waits until nothing waits to be sent and the copy is up to date: the sidebar shows neither line. */
export async function expectSynced(page: Page): Promise<void> {
  await expect(syncState(page)).toHaveAttribute('data-sync-state', 'idle');
}
