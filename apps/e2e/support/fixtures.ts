import { randomUUID } from 'node:crypto';
import { test as base } from '@playwright/test';
import { resetDatabase } from './stack';

/** An address no earlier test used, so its emails are told apart in the API's log, which keeps them all. */
export function newAddress(name: string): string {
  return `${name}-${randomUUID().slice(0, 8)}@e2e.test`;
}

// biome-ignore lint/suspicious/noConfusingVoidType: Playwright's type of a fixture that provides no value
export const test = base.extend<{ freshInstall: void }>({
  // Every test starts with an empty database, as the first run of a new install.
  freshInstall: [
    // Playwright reads the fixtures a function uses from its first parameter, so it has to be a destructuring pattern.
    // biome-ignore lint/correctness/noEmptyPattern: this fixture uses none
    async ({}, use) => {
      await resetDatabase();
      await use();
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
