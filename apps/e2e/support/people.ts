import type { Browser, BrowserContext, Page } from '@playwright/test';
import { appUrl } from './stack';

export type Person = { context: BrowserContext; page: Page };

/**
 * Another person in another browser: their own cookies, storage and local database, as on their own device. A test with
 * two people uses `page` for the first and this for the rest. Close each with `person.context.close()`.
 */
export async function newPerson(browser: Browser): Promise<Person> {
  const context = await browser.newContext({ baseURL: appUrl });
  return { context, page: await context.newPage() };
}
