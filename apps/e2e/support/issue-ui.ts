import { expect, type Page } from '@playwright/test';

/** The row of an issue in a list, by its ID (`ACM-1`, or `ACM-?` while its number is not known yet). */
export const issueRow = (page: Page, id: string) =>
  page.getByRole('main').getByRole('group', { name: new RegExp(`^${id.replace('?', '\\?')}:`) });

/**
 * "Create issue" in the header (or `C` with `key`), a title and the button (F7). Answers the ID in the toast: a final one online, `ACM-?`
 * while offline (F17). Call it once per page and test: the toasts of earlier calls are still on the page, and this reads the
 * first one it finds.
 */
export async function createIssue(page: Page, title: string, options: { key?: boolean } = {}): Promise<string> {
  const dialog = page.getByRole('dialog', { name: 'Create issue' });
  if (options.key) {
    // `C` from wherever the person is, as on an issue's own page. A page that has just loaded may not listen yet.
    await expect(async () => {
      if (!(await dialog.isVisible())) await page.keyboard.press('c');
      await expect(dialog).toBeVisible({ timeout: 500 });
    }).toPass({ intervals: [100, 250, 500], timeout: 10_000 });
  } else {
    await page.getByRole('banner').getByRole('button', { name: 'Create issue' }).click();
  }
  await dialog.getByRole('textbox', { name: 'Issue title' }).fill(title);
  await dialog.getByRole('button', { name: 'Create issue' }).click();
  await expect(dialog).toBeHidden();
  const toast = page.getByText(/^[A-Z]+-[\d?]+ created$/).first();
  await expect(toast).toBeAttached();
  return ((await toast.textContent()) ?? '').replace(' created', '');
}

/** Sets the status of an issue from its row: the status cell, then the option. */
export async function setStatus(page: Page, id: string, from: string, to: string): Promise<void> {
  await issueRow(page, id)
    .getByRole('button', { name: `Status: ${from}` })
    .click();
  await page.getByRole('dialog', { name: 'Change status' }).getByRole('option', { name: to }).click();
  await expect(issueRow(page, id)).toHaveAccessibleName(new RegExp(`, ${to},`));
}

/** Sets the status on an issue's own page: the status property, then the option. */
export async function setIssueStatus(page: Page, from: string, to: string): Promise<void> {
  await page.getByRole('button', { name: `Status: ${from}` }).click();
  await page.getByRole('dialog', { name: 'Change status' }).getByRole('option', { name: to }).click();
  await expect(page.getByRole('button', { name: `Status: ${to}` })).toBeVisible();
}
