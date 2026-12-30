import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expectSynced, goOffline, goOnline } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { createIssue } from '../support/issue-ui';
import { lineAtRest, overlap, scrolledHeight } from '../support/layout';
import { expectAfterPull } from '../support/pull';

// The sync indicator (F17, #441) in every layout. The sidebar footer shows it from 1024 px with the sidebar open; with
// the sidebar collapsed, at 800 px and at phone width it is drawn in the header card instead, calm and only while the
// browser is offline or syncing, or sync has stopped. Axe runs on each, in both colour modes.

const OFFLINE = 'Offline, changes will sync';
const STOPPED = 'Sync stopped. Reload the page.';
const STOPPED_FIELD = 'Sync stopped. Reload the page to continue.';
const headerLine = (page: Page) => page.getByRole('banner').locator('[data-sync-state]');
/** The line of a stopped sync under the header, where the sidebar is out of sight. */
const noticeLine = (page: Page) => page.locator('div:has(> main) > div > [data-sync-state]');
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

  // Hidden: the header shows it.
  await page.getByRole('button', { name: 'Sidebar', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /^Hidden/ }).click();
  await expect(headerLine(page)).toContainText(OFFLINE);
  await expect(headerLine(page)).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sync indicator: sidebar hidden, offline');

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

// #671: a 400 to the sync protocol stops sync for good on this page.
test('a sync that only a reload starts again says so, under the header and at a field', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  const comment = page.getByRole('textbox', { name: 'Add a comment' });
  await expect(comment).toBeEditable();

  await context.route('**/api/sync/**', (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'validation_failed', message: 'Refused by the test.' } } }),
  );
  await page.reload();
  await expect(noticeLine(page).getByText(STOPPED)).toBeVisible();
  // Its own line under the header: the header has no room for the words.
  await expect(headerLine(page)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: STOPPED })).toHaveCount(1);
  await comment.click();
  await expect(page.getByRole('main').getByText(STOPPED_FIELD)).toBeVisible();
  await expect(comment).not.toBeEditable();
  await expectNoSeriousAxeViolations(page, 'Sync stopped: phone');
  // Offline changes nothing about it: no sync is promised.
  await goOffline(context);
  await expect(noticeLine(page)).toContainText(STOPPED);
  await expect(headerLine(page)).toHaveCount(0);
  await goOnline(context);

  // At any width the line at a field lies on nothing after it, and the comment box's row stays as tall as it was.
  const main = page.getByRole('main');
  const atField = lineAtRest(main.getByText(STOPPED_FIELD));
  const elsewhere = main.getByRole('heading', { name: 'Activity' });
  for (const width of [1280, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await elsewhere.click();
    await expect(atField).toHaveCount(0);
    const before = await scrolledHeight(comment);
    await comment.click();
    await expect(atField).toHaveCount(1);
    expect(await scrolledHeight(comment), `comment box at ${width}`).toBe(before);

    await page.getByText('Add a description…').click();
    await expect(atField).toHaveCount(1);
    const subIssues = page.getByRole('region', { name: 'Sub-issues' });
    expect(await overlap(atField, subIssues), `description at ${width}`).toBe(0);

    await page.getByRole('textbox', { name: 'Title' }).click();
    const next = page.getByRole('region', { name: width >= 1024 ? 'Description' : 'Properties' });
    expect(await overlap(atField, next), `title at ${width}`).toBe(0);
  }

  // What it asks for works.
  await context.unroute('**/api/sync/**');
  await page.reload();
  await expect(comment).toBeEditable();
  await expect(noticeLine(page)).toHaveCount(0);
});

test('what is typed in the title or the new issue form is there after the reload a stopped sync asks for', async ({
  page,
  context,
}) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeEditable();
  // The shell's polite region: it is heard over an open dialog too.
  const stopped = page.getByRole('status').filter({ hasText: STOPPED });
  /** Sync asks the server again, as when the connection returns, and is refused for good. */
  const stopSync = async () => {
    await context.route('**/api/sync/**', (route) =>
      route.fulfill({ status: 400, json: { error: { code: 'validation_failed', message: 'Refused by the test.' } } }),
    );
    await goOffline(context);
    await goOnline(context);
    await expect(stopped).toBeVisible();
  };
  const reload = async () => {
    await context.unroute('**/api/sync/**');
    await page.reload();
    await expect(title).toBeEditable();
  };

  // `Esc` still throws an edit away after the stop: the reload doesn't bring it back.
  await title.fill('Half typed');
  await stopSync();
  await title.press('Escape');
  await expect(title).toHaveValue('Fix the login page');
  await reload();
  await expect(title).toHaveValue('Fix the login page');
  await expectSynced(page);

  // Still in the title: nothing has saved it yet.
  await title.fill('Fix the sign-in page');
  await stopSync();
  await reload();
  await expect(title).toHaveValue('Fix the sign-in page');
  await expectSynced(page);

  // The new issue form, also with what was typed after the stop.
  const form = page.getByRole('dialog', { name: 'Create issue' });
  await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: 'Create issue' }).click();
  await form.getByRole('textbox', { name: 'Issue title' }).fill('Order fuel');
  await stopSync();
  await form.getByRole('textbox', { name: 'Issue title' }).fill('Order fuel today');
  await context.unroute('**/api/sync/**');
  await page.reload();
  // The form opens again by itself, with what was in it.
  await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Order fuel today');
});

// Every kind of page, at phone widths and the narrowest tablet one: the header is as it was while synced, nothing
// scrolls sideways, and the line stands under the header.
test('a stopped sync takes no room from any header', async ({ page, context }) => {
  test.setTimeout(240_000);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');

  // A team with cycles and a saved view, so those pages are there to look at.
  await page.getByRole('link', { name: 'Settings of Acme Rockets' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Teams.*Acme Rockets/ })).toBeVisible();
  const teamSettings = new URL(page.url()).pathname;
  const team = teamSettings.replace('/settings/teams/', '/team/');
  const cycles = page.getByRole('region', { name: 'Cycles' });
  await cycles.getByText('Use cycles', { exact: true }).click();
  await expectAfterPull(page, async () => {
    await expect(cycles.getByRole('list', { name: 'Current and upcoming cycles' }).getByRole('listitem')).toHaveCount(
      3,
      {
        timeout: 1000,
      },
    );
  });
  await page.goto('/acme-rockets/project/ACM');
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Filter/ })
    .click();
  const filters = page.getByRole('complementary', { name: 'Filters' });
  await filters.getByRole('button', { name: 'Priority' }).click();
  await filters.getByText('Urgent', { exact: true }).click();
  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Open work');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/views\/[0-9a-f-]+$/);
  const view = new URL(page.url()).pathname;
  await expectSynced(page);

  const paths = [
    '/acme-rockets/my-issues',
    '/acme-rockets/inbox',
    '/acme-rockets/project/ACM',
    '/acme-rockets/issue/ACM-1',
    view,
    team,
    `${team}/cycles`,
    `${team}/cycle/1`,
    teamSettings,
    '/acme-rockets/project/ACM/settings',
    '/acme-rockets/settings',
    '/acme-rockets/settings/members',
    '/acme-rockets/settings/teams',
    '/acme-rockets/settings/labels',
    '/acme-rockets/settings/templates',
    '/acme-rockets/settings/appearance',
    '/acme-rockets/settings/keyboard',
    '/acme-rockets/settings/profile',
    '/acme-rockets/settings/notifications',
    '/acme-rockets/settings/tokens',
    '/acme-rockets/settings/webhooks',
    '/acme-rockets/no-such-page',
  ];
  const widths = [320, 360, 390, 414, 768];
  /** Where everything in the header card stands, and how far the page scrolls sideways. */
  const layout = () =>
    page.evaluate(async () => {
      // A resize reaches the media queries with the next frame, and React redraws after that.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const header = document.querySelector('main')?.parentElement?.firstElementChild;
      const parts = [...(header?.querySelectorAll('h1, nav, a, button') ?? [])].map((part) => {
        const { x, width } = part.getBoundingClientRect();
        return `${part.getAttribute('aria-label') ?? part.textContent}: ${Math.round(x)}+${Math.round(width)}`;
      });
      return {
        indicator: header?.querySelector('[data-sync-state]') != null,
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        parts,
      };
    });

  /**
   * The layout once two readings in a row agree and no sync line is in the header: after a resize the header may still
   * be rearranging itself, and a pull or a push in flight shows "Syncing…" there.
   */
  const settled = async () => {
    let last = await layout();
    await expect
      .poll(async () => {
        const before = JSON.stringify(last);
        last = await layout();
        return !last.indicator && JSON.stringify(last) === before;
      })
      .toBe(true);
    return last;
  };

  const synced = new Map<string, Awaited<ReturnType<typeof layout>>>();
  for (const path of paths) {
    await page.setViewportSize({ width: 1280, height: 800 });
    // The sidebar says "idle" before the session is confirmed too: the first pull's answer says the page has settled.
    const pulled = page.waitForResponse((response) => response.url().includes('/api/sync/pull'));
    await page.goto(path);
    await pulled;
    await expectSynced(page);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const before = await settled();
      expect(before.sideways, `${path} at ${width}`).toBe(0);
      synced.set(`${path} at ${width}`, before);
    }
  }

  await context.route('**/api/sync/**', (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'validation_failed', message: 'Refused by the test.' } } }),
  );
  for (const path of paths) {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(path);
    await expect(noticeLine(page), path).toContainText(STOPPED);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      await expect(noticeLine(page), `${path} at ${width}`).toBeVisible();
      await expect.poll(layout, { message: `${path} at ${width}` }).toEqual(synced.get(`${path} at ${width}`));
    }
  }
});
