import { expect, test } from '../support/fixtures';
import { listRow, openCommandMenu, quickCreate, runCommand, selectIssue } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// Relations (P15, #429): blocked by, blocking, related and duplicate of are added from `⌘K` and removed from the block
// under the sub-issues, with the keyboard only. The list shows a blocked icon with a name, and the second person sees
// each change after a pull. A guard in Ada's page records every mouse event.

test('relations are added and removed from the keyboard, and the second person sees them', async ({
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

  expect(await quickCreate(ada, 'Fix the login page')).toBe('ACM-1');
  expect(await quickCreate(ada, 'Add dark mode')).toBe('ACM-2');
  expect(await quickCreate(ada, 'Order more fuel')).toBe('ACM-3');
  expect(await quickCreate(ada, 'Pad inspection')).toBe('ACM-4');
  expect(await quickCreate(ada, 'Dark mode again')).toBe('ACM-5');

  /** `⌘K`, the command (found by the start of its title), the other issue found by a word of its title, `Enter`. */
  const relate = async (command: string, search: string, key: string) => {
    await runCommand(ada, command);
    const menu = ada.getByRole('dialog', { name: 'Command menu' });
    await expect(menu.getByRole('combobox')).toBeFocused();
    await ada.keyboard.type(search);
    await expect(menu.getByRole('option', { name: new RegExp(`^${key}`) })).toBeVisible();
    await ada.keyboard.press('Enter');
    await expect(menu).toBeHidden();
  };
  const relations = ada.getByRole('region', { name: 'Relations' });

  // The four types, from the issue view of ACM-1.
  await selectIssue(ada, 'ACM-1');
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await expect(relations).toHaveCount(0);
  await relate('mark as blocked by', 'dark mode', 'ACM-2');
  await relate('mark as blocking', 'fuel', 'ACM-3');
  await relate('relate to', 'inspection', 'ACM-4');
  await relate('mark as duplicate of', 'again', 'ACM-5');
  // The issue itself is never offered: a search for its own title finds nothing to pick.
  await openCommandMenu(ada);
  await ada.keyboard.type('mark as blocked by');
  await ada.keyboard.press('Enter');
  await ada.keyboard.type('login page');
  await expect(ada.getByRole('dialog', { name: 'Command menu' }).getByRole('option')).toHaveCount(0);
  await ada.keyboard.press('Escape');
  await ada.keyboard.press('Escape');
  await expect(ada.getByRole('dialog')).toBeHidden();

  for (const [group, key] of [
    ['Blocked by', 'ACM-2'],
    ['Blocks', 'ACM-3'],
    ['Related', 'ACM-4'],
    ['Duplicate of', 'ACM-5'],
  ] as const) {
    await expect(relations.getByRole('heading', { level: 3, name: group })).toBeVisible();
    await expect(relations.getByRole('link', { name: new RegExp(key) })).toBeVisible();
  }
  // "Mark as duplicate of" also canceled the issue: two mutations, one gesture.
  await expect(ada.getByRole('button', { name: 'Status: Canceled' })).toBeVisible();

  // The list says which issues are blocked: ACM-1 is blocked by ACM-2 (open), ACM-3 by ACM-1 (Canceled: not open).
  await ada.keyboard.press('Escape');
  await expect(ada).toHaveURL(/\/acme-rockets\/project\/ACM$/);
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(/, blocked/);
  await expect(listRow(ada, 'ACM-1').getByRole('img', { name: 'Blocked by an open issue' })).toBeVisible();
  await expect(listRow(ada, 'ACM-3')).not.toHaveAccessibleName(/blocked/);

  // The second person, who can see all five issues, sees the relations after a pull.
  await ben.goto('/acme-rockets/issue/ACM-1');
  await expectAfterPull(ben, async () => {
    const theirs = ben.getByRole('region', { name: 'Relations' });
    await expect(theirs.getByRole('link', { name: /ACM-2/ })).toBeVisible({ timeout: 1000 });
    await expect(theirs.getByRole('link', { name: /ACM-5/ })).toBeVisible({ timeout: 1000 });
  });
  await ben.goto('/acme-rockets/issue/ACM-2');
  await expectAfterPull(ben, async () => {
    const theirs = ben.getByRole('region', { name: 'Relations' });
    // Seen from the other end: ACM-2 blocks ACM-1.
    await expect(theirs.getByRole('heading', { level: 3, name: 'Blocks' })).toBeVisible({ timeout: 1000 });
    await expect(theirs.getByRole('link', { name: /ACM-1/ })).toBeVisible({ timeout: 1000 });
  });

  // Remove each one with the keyboard: focus goes to the next remove button, then to the issue menu.
  await selectIssue(ada, 'ACM-1');
  await ada.keyboard.press('Enter');
  await expect(relations).toBeVisible();
  const remove = (name: string) => ada.getByRole('button', { name: `Remove relation: ${name}` });
  await remove('blocked by ACM-2').focus();
  await ada.keyboard.press('Enter');
  await expect(remove('blocked by ACM-2')).toHaveCount(0);
  await expect(remove('blocks ACM-3')).toBeFocused();
  await ada.keyboard.press('Enter');
  await expect(remove('related to ACM-4')).toBeFocused();
  await ada.keyboard.press('Enter');
  await expect(remove('duplicate of ACM-5')).toBeFocused();
  await ada.keyboard.press('Enter');
  await expect(relations).toHaveCount(0);
  await expect(ada.getByRole('button', { name: 'More' })).toBeFocused();
  // Removing the duplicate leaves the issue Canceled: it is a status the person can change back.
  await expect(ada.getByRole('button', { name: 'Status: Canceled' })).toBeVisible();

  await expectAfterPull(ben, async () => {
    await ben.goto('/acme-rockets/issue/ACM-2');
    await expect(ben.getByRole('region', { name: 'Relations' })).toHaveCount(0, { timeout: 1000 });
  });

  // The issue menu reaches the same steps: "⋯" → Mark as blocking… → the command menu in its step.
  await ada.getByRole('button', { name: 'More' }).focus();
  await ada.keyboard.press('Enter');
  await ada.getByRole('menuitem', { name: 'Mark as blocking…' }).focus();
  await ada.keyboard.press('Enter');
  const menu = ada.getByRole('dialog', { name: 'Command menu' });
  await expect(menu.getByRole('combobox', { name: /Blocking/ })).toBeFocused();
  await ada.keyboard.type('pad');
  await ada.keyboard.press('Enter');
  await expect(relations.getByRole('link', { name: /ACM-4/ })).toBeVisible();
  await expect(relations.getByRole('heading', { level: 3, name: 'Blocks' })).toBeVisible();

  // Nothing above used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);
  await member.context.close();
});
