import { expectNoSeriousAxeViolations } from '../support/axe';
import { expectReadyForChanges } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { createIssue } from '../support/issue-ui';

// The editor's pickers and what it writes (#698), in a real browser: the `/` menu, the toolbar, the shortcut and the
// `:` picker, then the task boxes, the collapsible section, the colored code and the issue link of the text they make.

test('writes with the / menu and the toolbar, and works with the text it makes', async ({ page }) => {
  test.setTimeout(120_000);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  await expectReadyForChanges(page);

  await page.getByRole('button', { name: 'Add a description…' }).click();
  const description = page.getByRole('textbox', { name: 'Description' });
  await expect(description).toBeFocused();
  await page.keyboard.type('/task');
  await expect(page.getByRole('listbox', { name: 'Commands' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue: / menu open');
  await page.keyboard.press('Enter');
  // `Enter` continues the list, and on an empty item ends it.
  for (const line of ['buy milk', 'bread', '']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  for (const line of ['+++ More', 'hidden words', '+++', '', '```ts', 'const a = 1;', '```', '', 'Part of ACM-1']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Escape');
  await expect(description).toHaveCount(0);

  const main = page.getByRole('main');
  const milk = main.getByRole('checkbox', { name: 'buy milk' });
  await milk.check();
  await expect(milk).toBeChecked();
  // Ticking did not open the editor.
  await expect(description).toHaveCount(0);

  await expect(main.getByText('hidden words')).toBeHidden();
  await main.getByText('More', { exact: true }).click();
  await expect(main.getByText('hidden words')).toBeVisible();
  await expect(description).toHaveCount(0);

  await expect(main.locator('pre code.language-ts span').first()).toHaveText('const');
  await expect(main.locator('a[href="/acme-rockets/issue/ACM-1"][title="Fix the login page"]')).toContainText('ACM-1');
  await expectNoSeriousAxeViolations(page, 'Issue: a description with a task list, a section, code and an issue link');

  // The tick was saved.
  await page.reload();
  await expect(main.getByRole('checkbox', { name: 'buy milk' })).toBeChecked();
  await expect(main.getByRole('checkbox', { name: 'bread' })).not.toBeChecked();
  await expectReadyForChanges(page);

  // A comment: the toolbar and the shortcut on selected text, then an emoji.
  const comment = page.getByRole('textbox', { name: 'Add a comment' });
  await expect(comment).toBeEditable();
  await comment.focus();
  await page.keyboard.type('shipped');
  await page.keyboard.press('ControlOrMeta+a');
  const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
  await expect(toolbar).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue: formatting toolbar');
  await toolbar.getByRole('button', { name: 'Bold' }).click();
  await expect(comment).toHaveValue('**shipped**');
  await expect(comment).toBeFocused();
  // The app's own shortcuts follow the platform the page reports, and `Desktop Chrome` reports Windows on every host,
  // so `ControlOrMeta` would send `⌘` on a Mac, which the app does not read there.
  await page.keyboard.press('Control+Shift+X');
  await expect(comment).toHaveValue('**~~shipped~~**');
  // `⌘Z` undoes what the editor put in.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(comment).toHaveValue('**shipped**');
  // A Mac's text fields do not move the caret on `End`.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  await page.keyboard.type(' :rocke');
  await expect(page.getByRole('listbox', { name: 'Emoji' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(comment).toHaveValue('**shipped** 🚀');
});
