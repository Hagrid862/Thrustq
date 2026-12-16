import { expect, type Page } from '@playwright/test';

/** What the shell worker (#457) keeps in this browser: the addresses of its cached pages and files, per cache. */
export type ShellCaches = { name: string; urls: string[] }[];

/** Reads the shell worker's caches (`thrustq-shell-<build>`) from the page. */
export function readShell(page: Page): Promise<ShellCaches> {
  return page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('thrustq-shell-'));
    return Promise.all(
      names.map(async (name) => ({
        name,
        urls: (await (await caches.open(name)).keys()).map((request) => request.url),
      })),
    );
  });
}

/**
 * Waits until the worker controls this page and has kept the page and a built file of it: the moment the app can be
 * reloaded without the network. A first visit gets there by the page telling the worker what it loaded.
 */
export async function expectShellKept(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null);
        const urls = (await readShell(page)).flatMap((cache) => cache.urls);
        const here = urls.includes(page.url());
        const built = urls.some((url) => url.includes('/_next/static/'));
        return controlled && here && built;
      },
      { message: 'the shell worker controls the page and has kept it', timeout: 20_000 },
    )
    .toBe(true);
}

/** Console messages of the page that name the Content Security Policy: the worker or a kept page must raise none. */
export function watchCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|csp/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}
