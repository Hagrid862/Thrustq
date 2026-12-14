import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, test } from '../support/fixtures';
import { openCommandMenu, quickCreate, runCommand } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// #426: an owner turns cycles on in team settings and sees three cycles; a member does not see the settings; an issue
// is put in a cycle and taken out of it with the keyboard, in the picker and in the command menu.

test('an owner turns cycles on, a member sees no settings, and the issue joins and leaves a cycle by keyboard', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await ada.goto('/acme-rockets/project/ACM');
  expect(await quickCreate(ada, 'Plan the launch')).toBe('ACM-1');

  // Team settings: cycles are off, so there is no list; turning them on creates the current cycle and the next two.
  await ada.getByRole('link', { name: 'Settings of Acme Rockets' }).click();
  await expect(ada.getByRole('heading', { level: 1, name: 'Team settings' })).toBeVisible();
  const cycles = ada.getByRole('region', { name: 'Cycles' });
  await expect(cycles.getByRole('switch', { name: 'Use cycles' })).not.toBeChecked();
  await expect(cycles.getByRole('list', { name: 'Current and upcoming cycles' })).toHaveCount(0);
  // The switch itself is visually hidden: the click goes to its label, as a person's does.
  await cycles.getByText('Use cycles', { exact: true }).click();
  const list = cycles.getByRole('list', { name: 'Current and upcoming cycles' });
  await expectAfterPull(ada, async () => {
    await expect(list.getByRole('listitem')).toHaveCount(3, { timeout: 1000 });
  });
  await expect(list.getByRole('listitem').first()).toContainText('Cycle 1');
  await expect(list.getByRole('listitem').first()).toContainText('Current');
  await expectNoSeriousAxeViolations(ada, 'Team settings: cycles');

  // Rename the running cycle; the name is the cycle's everywhere.
  await cycles.getByRole('button', { name: 'Rename Cycle 1' }).click();
  await ada.getByRole('textbox', { name: 'Name of Cycle 1' }).fill('Launch sprint');
  await ada.keyboard.press('Enter');
  await expectAfterPull(ada, async () => {
    await expect(cycles.getByRole('button', { name: 'Rename Launch sprint' })).toBeVisible({ timeout: 1000 });
  });
  const settingsUrl = ada.url();

  // A member gets the page that does not exist, not the settings.
  await ben.goto(settingsUrl);
  await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
  await expect(ben.getByRole('region', { name: 'Cycles' })).toHaveCount(0);

  // The issue joins the running cycle with the keyboard alone. Ben gets the cycles with a pull: he sees them too.
  await ada.goto('/acme-rockets/issue/ACM-1');
  await expect(ada.getByRole('heading', { level: 1 })).toBeVisible();
  const row = ada.getByRole('button', { name: 'Cycle: No cycle' });
  await expect(row).toBeVisible();
  await guardAgainstMouse(ada);
  await row.focus();
  await ada.keyboard.press('Enter');
  const picker = ada.getByRole('dialog', { name: 'Set cycle' });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('option')).toHaveCount(4);
  await expectNoSeriousAxeViolations(ada, 'Issue view: cycle picker');
  await ada.keyboard.type('launch');
  await ada.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect(ada.getByRole('button', { name: /^Cycle: Launch sprint, / })).toBeVisible();

  await ben.goto('/acme-rockets/issue/ACM-1');
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('button', { name: /^Cycle: Launch sprint, / })).toBeVisible({ timeout: 1000 });
  });

  // Out again from the command menu, and in again from it.
  await runCommand(ada, 'remove from cycle');
  await expect(ada.getByRole('button', { name: 'Cycle: No cycle' })).toBeVisible();
  // The menu is gone before the next one opens: it would otherwise reopen with the old query.
  await expect(ada.getByRole('dialog', { name: 'Command menu' })).toBeHidden();
  await openCommandMenu(ada);
  await ada.keyboard.type('add to cycle');
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('dialog', { name: 'Command menu' }).getByRole('option')).toHaveCount(3);
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('button', { name: /^Cycle: Launch sprint, / })).toBeVisible();
  // None of it, on Ada's side, used the mouse.
  expect(await mouseEvents(ada)).toEqual([]);
});
