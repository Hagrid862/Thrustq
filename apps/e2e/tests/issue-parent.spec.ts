import { expect, test } from '../support/fixtures';
import { listRow, quickCreate, runCommand, selectIssue } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// Sub-issues, the second way in (#451): an existing issue is added to the block from the command menu's picker, a
// parent is set and removed from `⌘K` and the issue menu, with the keyboard only. The picker lists only issues that can
// be a sub-issue here, and the second person sees each change after a pull. A guard in Ada's page records every mouse
// event.

test('an existing issue is added as a sub-issue, a parent is set and removed, all from the keyboard', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await guardAgainstMouse(ada);

  expect(await quickCreate(ada, 'Launch checklist')).toBe('ACM-1');
  // The first toast is still up when the next issue is made, so the later IDs are read from the list.
  for (const [number, title] of [
    [2, 'Pad inspection'],
    [3, 'Order more fuel'],
  ] as const) {
    await quickCreate(ada, title);
    await expect(listRow(ada, `ACM-${number}`)).toContainText(title);
  }

  const menu = ada.getByRole('dialog', { name: 'Command menu' });
  const block = ada.getByRole('region', { name: 'Sub-issues' });
  const parentLink = ada.getByRole('link', { name: /^Sub-issue of/ });
  /** Replaces what the open step's input holds with `text` (Backspace first, as a person would) and waits for it. */
  const options = async (text: string) => {
    const field = menu.getByRole('combobox');
    for (const _ of await field.inputValue()) await ada.keyboard.press('Backspace');
    await ada.keyboard.type(text);
    await expect(field).toHaveValue(text);
  };

  // "Add existing issue…" in the block of ACM-1, from the keyboard: the picker is the command menu's, in its own step.
  await selectIssue(ada, 'ACM-1');
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('heading', { level: 1, name: 'Launch checklist' })).toBeVisible();
  await block.getByRole('button', { name: 'Add existing issue…' }).focus();
  await ada.keyboard.press('Enter');
  await expect(menu.getByRole('combobox', { name: /Sub-issue/ })).toBeFocused();
  // The issue itself is never offered.
  await options('checklist');
  await expect(menu.getByRole('option')).toHaveCount(0);
  await options('inspection');
  await expect(menu.getByRole('option', { name: /\bACM-2\b/ })).toBeVisible();
  await ada.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(block.getByRole('link', { name: /ACM-2/ })).toBeVisible();
  await expect(block.getByText('0/1')).toBeVisible();

  // It is a sub-issue now, so the picker no longer offers it.
  await ada.getByRole('button', { name: 'Add existing issue…' }).focus();
  await ada.keyboard.press('Enter');
  await expect(menu.getByRole('combobox', { name: /Sub-issue/ })).toBeFocused();
  await options('inspection');
  await expect(menu.getByRole('option')).toHaveCount(0);
  await ada.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // The second person sees the sub-issue after a pull, from both ends.
  await ben.goto('/acme-rockets/issue/ACM-2');
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('link', { name: /^Sub-issue of.*ACM-1/ })).toBeVisible({ timeout: 1000 });
  });

  // "Set parent…" from `⌘K` on ACM-3, which is a top-level issue: ACM-2 is a sub-issue, so only ACM-1 can be the parent.
  await ada.keyboard.press('Escape');
  await expect(ada).toHaveURL(/\/acme-rockets\/project\/ACM$/);
  await selectIssue(ada, 'ACM-3');
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('heading', { level: 1, name: 'Order more fuel' })).toBeVisible();
  await expect(parentLink).toHaveCount(0);
  await runCommand(ada, 'set parent');
  await expect(menu.getByRole('combobox', { name: /Parent/ })).toBeFocused();
  await options('inspection');
  await expect(menu.getByRole('option')).toHaveCount(0);
  await options('checklist');
  await expect(menu.getByRole('option', { name: /\bACM-1\b/ })).toBeVisible();
  await ada.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(parentLink).toContainText('ACM-1');
  // A sub-issue has no block of its own, and "Remove parent" is there now.
  await expect(block).toHaveCount(0);

  // "Remove parent" in `⌘K` ("remove" is found by the start of its title only).
  await runCommand(ada, 'remove parent');
  await expect(menu).toBeHidden();
  await expect(parentLink).toHaveCount(0);

  // The issue menu has the same two: "Set parent…" continues in the command menu, and with no parent there is no "Remove parent".
  await ada.getByRole('button', { name: 'More' }).focus();
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('menuitem', { name: 'Remove parent' })).toHaveCount(0);
  await ada.getByRole('menuitem', { name: 'Set parent…' }).focus();
  await ada.keyboard.press('Enter');
  await expect(menu.getByRole('combobox', { name: /Parent/ })).toBeFocused();
  await options('checklist');
  await ada.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(parentLink).toContainText('ACM-1');
  await ada.getByRole('button', { name: 'More' }).focus();
  await ada.keyboard.press('Enter');
  await ada.getByRole('menuitem', { name: 'Remove parent' }).focus();
  await ada.keyboard.press('Enter');
  await expect(parentLink).toHaveCount(0);

  // The second person sees ACM-3 without a parent, and ACM-1 with one sub-issue.
  await ben.goto('/acme-rockets/issue/ACM-1');
  await expectAfterPull(ben, async () => {
    const theirs = ben.getByRole('region', { name: 'Sub-issues' });
    await expect(theirs.getByRole('link', { name: /ACM-2/ })).toBeVisible({ timeout: 1000 });
    await expect(theirs.getByRole('link', { name: /ACM-3/ })).toHaveCount(0, { timeout: 1000 });
  });

  // Nothing above used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);
  await member.context.close();
});
