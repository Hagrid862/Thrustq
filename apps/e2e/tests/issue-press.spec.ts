import type { Page } from '@playwright/test';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { createIssue } from '../support/issue-ui';

// The issue page and Create issue (#689): a press below the description editor lands although the editor gives way to
// the text on the way, with a mouse and with a finger, a title being typed is kept when the browser goes back, and `C`
// says what is true at an address of a workspace the person is not in.

/** The issue page with the description editor open and focused, taller than what it will show as once left. */
async function writingADescription(page: Page): Promise<void> {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  await page.getByRole('button', { name: 'Add a description…' }).click();
  // Empty lines take room in the editor and none in the text it gives way to.
  await page.getByRole('textbox', { name: 'Description' }).fill(`One line.${'\n'.repeat(8)}`);
}

/** The press has done its work, and the text is kept. */
async function expectSubIssueForm(page: Page): Promise<void> {
  await expect(page.getByRole('textbox', { name: 'Sub-issue title' })).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Description' })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('One line.')).toBeVisible();
}

test('a click below the description editor lands', async ({ page }) => {
  await writingADescription(page);
  const add = page.getByRole('button', { name: 'Add sub-issue' });
  const box = await add.boundingBox();
  if (!box) throw new Error('Nothing to press');
  // Near its lower edge, where the least move upwards would take the button from under the pointer.
  await add.click({ position: { x: box.width / 2, y: box.height - 2 }, delay: 100 });
  await expectSubIssueForm(page);
});

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a tap below the description editor lands', async ({ page }) => {
    await writingADescription(page);
    await page.getByRole('button', { name: 'Add sub-issue' }).tap();
    await expectSubIssueForm(page);
  });
});

test('going back with the caret in the title keeps what was typed', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/project/ACM');
  // Into the issue inside the app, so that going back stays in it.
  const link = page.getByRole('main').getByRole('link', { name: /Fix the login page/ });
  await link.click();
  const title = page.getByRole('textbox', { name: 'Title' });
  await title.fill('Fix the sign-in page');
  await expect(title).toBeFocused();
  await page.goBack();
  await expect(title).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link', { name: /Fix the sign-in page/ })).toBeVisible();
});

test('at an address of another workspace, C says there is no access', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await page.goto('/somewhere-else/my-issues');
  const refusal = page.getByText('This workspace doesn’t exist, or you don’t have access to it.');
  // Until the session answers, `C` says it is still checking.
  await expect(async () => {
    await page.keyboard.press('c');
    await expect(refusal.first()).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
