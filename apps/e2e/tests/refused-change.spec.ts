import type { BrowserContext, Page, Route } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expectQueued, expectSynced, goOffline, goOnline } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { createIssue } from '../support/issue-ui';
import { compose } from '../support/stack';

// A change the server keeps refusing (#678): sync stops, the person is shown what it is with the text to copy, and it
// goes only when they discard it; then everything else syncs. The refusal is the real server's: the test adds a key to
// that one change on its way out, which the request checks of the API answer with a `400`.

const REFUSED = 'Sync stopped. A change couldn’t be sent.';
const NEW_TITLE = 'Dark mode flickers';
const NEW_COMMENT = 'Only in Safari, after the second reload';
const OLD_COMMENT = 'Still reproducible on Monday';

type Mode = 'down' | 'busy' | 'refuse';

/** Holds back or spoils every push of the context, by `mode`. */
async function spoilPushes(context: BrowserContext) {
  const state = { mode: 'down' as Mode };
  await context.route('**/api/sync/push', async (route: Route) => {
    if (state.mode === 'down') return route.abort('connectionfailed');
    if (state.mode === 'busy') {
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    const body = route.request().postDataJSON() as {
      mutations: { name: string; args: { title?: string }; extra?: true }[];
    };
    for (const mutation of body.mutations) {
      if (mutation.name === 'issue.create' && mutation.args.title === NEW_TITLE) mutation.extra = true;
    }
    return route.continue({ postData: JSON.stringify(body) });
  });
  return state;
}

/** Runs a sync round at once, as when the connection returns, which also ends the wait after a failed push. */
async function reconnect(context: BrowserContext): Promise<void> {
  await goOffline(context);
  await goOnline(context);
}

const sql = (query: string) =>
  compose(['exec', '-T', 'db', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: query });

const review = (page: Page) => page.getByRole('button', { name: 'Review change' }).filter({ visible: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'A change couldn’t be sent' });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function comment(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Add a comment' }).fill(text);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByRole('main').getByText(text)).toBeVisible();
}

test('a change the server refuses is shown with its text and goes only when discarded; the rest then syncs', async ({
  page,
  context,
}) => {
  test.setTimeout(150_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await expectSynced(page);

  const pushes = await spoilPushes(context);
  await page.getByRole('main').getByRole('link', { name: 'Fix the login page' }).click();
  await comment(page, OLD_COMMENT);
  await createIssue(page, NEW_TITLE, { key: true });
  await page.getByRole('banner').getByRole('link', { name: 'Triage' }).click();
  await page.getByRole('main').getByRole('link', { name: NEW_TITLE }).click();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(NEW_TITLE);
  await comment(page, NEW_COMMENT);
  await expectQueued(page, 3);

  // A failure that may pass offers nothing to discard.
  pushes.mode = 'busy';
  const answered = page.waitForResponse((response) => response.url().endsWith('/api/sync/push'));
  await reconnect(context);
  await answered;
  await expect(page.getByRole('navigation', { name: 'Sidebar' }).getByText('Offline, changes will sync')).toBeVisible();
  await expect(review(page)).toHaveCount(0);

  pushes.mode = 'refuse';
  await reconnect(context);
  await expect(review(page)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: REFUSED })).toHaveCount(1);
  // The comment made before the refused change went; the change itself and what needs it wait.
  await expectQueued(page, 2);
  expect(await sql('select body from comment')).toBe(`${OLD_COMMENT}\n`);

  // Another tab says the same, and a reload keeps it.
  const other = await context.newPage();
  await other.goto('/acme-rockets/issue/ACM-1');
  await expect(review(other)).toBeVisible();
  await page.reload();
  await expect(review(page)).toBeVisible();

  // Nothing is sent past the refused change, however long it stays.
  expect(await sql('select count(*) from issue')).toBe('1\n');

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(review(page)).toBeVisible();
    await expectNoSeriousAxeViolations(page, `Refused change: line at ${width}`);
    await review(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('heading', { name: `New issue “${NEW_TITLE}” in Triage` })).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: 'Discard 2 changes' })).toBeInViewport();
    expect(await sideways(page), `sideways scroll at ${width}`).toBe(0);
    await expectNoSeriousAxeViolations(page, `Refused change: dialog at ${width}`);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
  }

  // By keyboard: open, read and copy the text, and confirm the discard.
  await review(page).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toHaveValue(NEW_TITLE);
  await expect(dialog(page).getByRole('textbox', { name: 'Comment' })).toHaveValue(NEW_COMMENT);
  await expect(dialog(page)).toContainText('Discarding it also discards 1 change that needs it:');
  await expect(dialog(page)).toContainText('No other changes are waiting.');
  await dialog(page)
    .getByRole('button', { name: /^Copy comment: / })
    .press('Enter');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(NEW_COMMENT);

  await dialog(page).getByRole('button', { name: 'Discard 2 changes' }).press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Discard 2 changes?' });
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectNoSeriousAxeViolations(page, 'Refused change: confirm');
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(dialog(page)).toBeVisible();
  await expectQueued(page, 2);

  await dialog(page).getByRole('button', { name: 'Discard 2 changes' }).press('Enter');
  await confirm.getByRole('button', { name: 'Discard', exact: true }).press('Enter');

  await expect(dialog(page)).toBeHidden();
  await expect(review(page)).toHaveCount(0);
  await expect(review(other)).toHaveCount(0);
  await expect(page.locator('#content')).toBeFocused();
  await expectSynced(page);
  await expectQueued(page, 0);
  expect(await sql('select title from issue')).toBe('Fix the login page\n');
  expect(await sql('select body from comment')).toBe(`${OLD_COMMENT}\n`);

  // Sync runs again, in this tab and the other.
  await other.getByRole('textbox', { name: 'Add a comment' }).fill('And fixed on Tuesday');
  await other.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect.poll(() => sql('select count(*) from comment')).toBe('2\n');
});
