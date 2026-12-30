import type { Locator, Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { choose, openCommandMenu, quickCreate, runCommand, selectIssue } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

/**
 * Focus on the row of a property and `Enter` opens its picker. A page that has just loaded may not listen yet, or may
 * draw the row again and drop the focus, so the focus and the key are repeated until the picker is there (the same
 * reason as `pressUntilOpen`), and never pressed into an open picker.
 */
async function openPickerFromRow(page: Page, row: Locator, picker: Locator): Promise<void> {
  await expect(async () => {
    if (!(await picker.isVisible())) {
      await row.focus();
      await page.keyboard.press('Enter');
    }
    await expect(picker).toBeVisible({ timeout: 500 });
  }).toPass({ intervals: [100, 250, 500], timeout: 10_000 });
}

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
  await expect(ada.getByRole('heading', { level: 1, name: /Teams.*Acme Rockets/ })).toBeVisible();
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
  // Axe misses the accent pill behind a segment that is scrolled off the top, and reads its label on the grey: scan with
  // the control on the screen.
  await ada.getByRole('radiogroup', { name: 'Team access' }).scrollIntoViewIfNeeded();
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
  const picker = ada.getByRole('dialog', { name: 'Set cycle' });
  await openPickerFromRow(ada, row, picker);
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

// #427: the cycle pages. The team's current cycle opens from the sidebar with its issues as a list or a board and its
// progress, done out of total; the Cycles page lists the cycles with theirs; the keyboard moves an issue to Done and the
// progress follows; and axe has nothing serious to say on any of them.

test('the cycle pages show a cycle’s issues with their progress, and pass axe', async ({ page }) => {
  test.setTimeout(180_000);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await expect(page.getByRole('button', { name: 'Acme Rockets' }).first()).toBeVisible();
  expect(await quickCreate(page, 'Plan the launch')).toBe('ACM-1');
  // The first toast may still be up, and `quickCreate` answers the first one it finds: the ID is checked on the list.
  await quickCreate(page, 'Order more fuel');
  await expect(page.getByRole('main').getByRole('group', { name: /^ACM-2: Order more fuel/ })).toBeVisible();

  // Cycles on: the sidebar gets "Current cycle" and "Cycles" under the team once the cycles have arrived.
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  await expect(sidebar.getByRole('link', { name: 'Cycles', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Settings of Acme Rockets' }).click();
  const settings = page.getByRole('region', { name: 'Cycles' });
  await settings.getByText('Use cycles', { exact: true }).click();
  // The app's sidebar is back with the page before the settings.
  await page.getByRole('link', { name: 'Back to app' }).click();
  await expect(page).toHaveURL(/\/project\/ACM(\?|$)/);
  await expectAfterPull(page, async () => {
    await expect(sidebar.getByRole('link', { name: 'Current cycle' })).toBeVisible({ timeout: 1000 });
  });
  await expect(sidebar.getByRole('link', { name: 'Cycles', exact: true })).toBeVisible();

  // Both issues join the running cycle, from the issue page with the keyboard.
  for (const key of ['ACM-1', 'ACM-2']) {
    await page.goto(`/acme-rockets/issue/${key}`);
    const row = page.getByRole('button', { name: 'Cycle: No cycle' });
    await expect(row).toBeVisible();
    await openPickerFromRow(page, row, page.getByRole('dialog', { name: 'Set cycle' }));
    await page.keyboard.type('cycle 1');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /^Cycle: Cycle 1, / })).toBeVisible();
  }

  // The cycle page: the title says where it is, its dates and "Current", and no progress yet: nothing is done.
  await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: 'Current cycle' }).click();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toContainText('Cycle 1');
  await expect(title).toContainText('Current');
  await expect(title).toContainText('0 of 2 issues done');
  await expect(page.getByRole('link', { name: 'Plan the launch' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order more fuel' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Cycle page: list');

  await page.getByText('Board', { exact: true }).click();
  await expect(page.getByRole('group', { name: /Backlog/ })).toBeVisible();
  await expect(page.getByRole('listitem', { name: /^ACM-1:/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Cycle page: board');
  await page.getByText('List', { exact: true }).click();

  // Keyboard only: ACM-1 goes to Done and the progress follows at once.
  await guardAgainstMouse(page);
  await selectIssue(page, 'ACM-1');
  await choose(page, 's', 'status', 'done');
  await expect(title).toContainText('1 of 2 issues done');
  expect(await mouseEvents(page)).toEqual([]);

  // The Cycles page lists the cycle with the same progress, and each is a link to its page.
  await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: 'Cycles', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Cycles');
  const current = page.getByRole('region', { name: 'Current', exact: true });
  await expect(current.getByRole('link', { name: /^Cycle 1, .*\S, 1 of 2 issues done$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Upcoming' }).getByRole('link')).toHaveCount(2);
  await expectNoSeriousAxeViolations(page, 'Cycles page');
  await current.getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Cycle 1');

  // An upcoming cycle has no issue yet: the empty state of a cycle page.
  await page.goBack();
  await page.getByRole('region', { name: 'Upcoming' }).getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Cycle 2');
  await expect(page.getByText('No issues in this cycle yet.')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Cycle page: no issues yet');

  // The team's list filters by cycle (#433): "Current" keeps the issues of Cycle 1 (ACM-1 is Done, in its collapsed group),
  // "Upcoming" has none.
  await page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('link', { name: 'Acme Rockets', exact: true })
    .click();
  await expect(page.getByRole('link', { name: 'Order more fuel' })).toBeVisible();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const filters = page.getByRole('complementary', { name: 'Filters' });
  await filters.getByRole('button', { name: 'Cycle', exact: true }).click();
  await filters.getByText('Upcoming', { exact: true }).click();
  // In `main`: the same sentence is also said in the shell's live region.
  await expect(page.getByRole('main').getByText('No issues match these filters.')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Team list: cycle filter, no match');
  await filters.getByText('Upcoming', { exact: true }).click();
  await filters.getByText('Current', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Order more fuel' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Filters' }).getByRole('button', { name: /^Cycle/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Team list: cycle filter, Current');
});
