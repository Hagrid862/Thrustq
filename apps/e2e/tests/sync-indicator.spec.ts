import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { goOffline, goOnline } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';

// The sync indicator (F17, #441) in every layout. The sidebar footer shows it from 1024 px with the sidebar open; with
// the sidebar collapsed, at 800 px and at phone width it is drawn in the header card instead, calm and only while the
// browser is offline or syncing. Axe runs on each, in both colour modes.

const OFFLINE = 'Offline, changes will sync';
const headerLine = (page: Page) => page.getByRole('banner').locator('[data-sync-state]');
const sidebarLine = (page: Page) =>
  page.getByRole('navigation', { name: 'Sidebar' }).locator('[data-sync-state]').getByText(OFFLINE);

test('going offline shows the indicator when the sidebar is collapsed, at 800 px and on a phone, and coming back hides it', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  // The workspace is named by its slug until the first sync ends.
  await expect(page.getByRole('button', { name: 'Acme Rockets' }).first()).toBeVisible();
  await expect(headerLine(page)).toHaveCount(0);

  // The sidebar is open: its footer shows the line and the header does not, so it is not drawn twice.
  await goOffline(context);
  await expect(sidebarLine(page)).toBeVisible();
  await expect(headerLine(page)).not.toBeVisible();

  // Collapsed: the header shows it.
  await page.getByRole('button', { name: 'Toggle sidebar' }).first().click();
  await expect(headerLine(page)).toContainText(OFFLINE);
  await expect(headerLine(page)).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sync indicator: sidebar collapsed, offline');

  // 800 px: no sidebar at all.
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(headerLine(page)).toContainText(OFFLINE);
  await expect(headerLine(page)).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sync indicator: 800 px, offline');

  // Phone: the icon, with the words kept for a screen reader.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(headerLine(page)).toContainText(OFFLINE);
  await expect(headerLine(page)).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sync indicator: phone, offline');
  // The page announces it once, in the one polite region of the shell.
  await expect(page.getByRole('status').filter({ hasText: OFFLINE })).toHaveCount(1);

  // The connection is back: the line goes away at every width.
  await goOnline(context);
  await expect(headerLine(page)).toHaveCount(0);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(headerLine(page)).toHaveCount(0);
});
