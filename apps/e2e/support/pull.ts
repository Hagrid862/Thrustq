import { expect, type Page } from '@playwright/test';

/** What a person does to see what others changed: the tab gets focus, and the sync engine pulls (ADR 0002). */
export async function pull(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

/**
 * Asserts what a person sees on `page` after a pull, without a reload. The app also pulls every 30 seconds in a
 * visible tab; this does not wait for that, it asks for a pull (the focus event) before each look and looks again
 * until `assertion` holds, so it waits for a condition, never for a time.
 */
export async function expectAfterPull(page: Page, assertion: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await pull(page);
    await assertion();
  }).toPass({ intervals: [250, 500, 1000], timeout: 20_000 });
}

/**
 * A pull whose answer has come: for the checks that something is NOT there yet, which would hold just as well if the
 * pull had not happened. `pull` alone only asks for it.
 */
export async function pullAndWait(page: Page): Promise<void> {
  const answered = page.waitForResponse((response) => response.url().includes('/api/sync/pull'));
  await pull(page);
  await answered;
}
