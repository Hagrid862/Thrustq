import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, test } from '../support/fixtures';
import { quickCreate } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// #444 (P5): an owner shares a saved view with the team with the keyboard, the member finds it under "Team views" and
// can only save it as a view of their own, and stopping the sharing takes it from the member's sidebar.

test('a view is shared with the team by keyboard, opened by the member who cannot change it, and taken back', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;

  // A view of the team's project: the filters on screen, saved under a name.
  await ada.goto('/acme-rockets/project/ACM');
  expect(await quickCreate(ada, 'Plan the launch')).toBe('ACM-1');
  await ada.getByRole('button', { name: 'Filter', exact: true }).click();
  await ada.getByRole('complementary', { name: 'Filters' }).getByText('Backlog', { exact: true }).click();
  await ada.getByRole('button', { name: 'Save view' }).click();
  await ada.getByRole('textbox', { name: 'Name' }).fill('Launch backlog');
  await ada.getByRole('textbox', { name: 'Name' }).press('Enter');
  await expect(ada).toHaveURL(/\/acme-rockets\/views\//);
  await expect(ada.getByRole('heading', { level: 1, name: 'Launch backlog' })).toBeVisible();
  await expect(
    ada.getByRole('list', { name: 'Saved views' }).getByRole('link', { name: 'Launch backlog' }),
  ).toBeVisible();
  const viewUrl = ada.url();

  // Personal: Ben has no view, and its address is the page that does not exist for him.
  await ben.goto(viewUrl);
  await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();

  // Share it with the keyboard alone: menu, Share with team, the confirmation.
  await guardAgainstMouse(ada);
  await ada.getByRole('button', { name: 'View menu' }).focus();
  await ada.keyboard.press('Enter');
  const menu = ada.getByRole('menu', { name: 'View menu' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Save as new view',
    'Export as CSV',
    'Rename view',
    'Duplicate view',
    'Copy link',
    'Share with team',
    'Delete view',
  ]);
  // The menu highlights an item, it does not focus it: arrow down until Share with team is the highlighted one.
  const share = menu.getByRole('menuitem', { name: 'Share with team' });
  for (let presses = 0; presses < 7 && (await share.getAttribute('data-highlighted')) === null; presses++) {
    await ada.keyboard.press('ArrowDown');
  }
  await expect(share).toHaveAttribute('data-highlighted', '');
  await ada.keyboard.press('Enter');
  const dialog = ada.getByRole('dialog', { name: 'Share “Launch backlog” with Acme Rockets?' });
  await expect(dialog).toBeVisible();
  await expectNoSeriousAxeViolations(ada, 'Saved view: share with team');
  await ada.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  // It moves to "Team views" in her own sidebar.
  const teamViews = ada.getByRole('list', { name: 'Team views' });
  await expect(teamViews.getByRole('link', { name: /^Launch backlog/ })).toBeVisible();
  await expect(ada.getByRole('list', { name: 'Saved views' })).toHaveCount(0);
  expect(await mouseEvents(ada)).toEqual([]);

  // Ben receives it without reloading, opens it, and can only make a copy of his own.
  await ben.goto('/acme-rockets/project/ACM');
  await expectAfterPull(ben, async () => {
    await expect(
      ben.getByRole('list', { name: 'Team views' }).getByRole('link', { name: /^Launch backlog/ }),
    ).toBeVisible({ timeout: 1000 });
  });
  await ben
    .getByRole('list', { name: 'Team views' })
    .getByRole('link', { name: /^Launch backlog/ })
    .click();
  await expect(ben.getByRole('heading', { level: 1, name: 'Launch backlog' })).toBeVisible();
  await ben.getByRole('button', { name: 'View menu' }).click();
  await expect(ben.getByRole('menu', { name: 'View menu' }).getByRole('menuitem')).toHaveText([
    'Save as new view',
    'Export as CSV',
    'Duplicate view',
    'Copy link',
  ]);
  await expectNoSeriousAxeViolations(ben, 'Saved view: shared, as a reader');
  await ben.keyboard.press('Escape');

  // Stopping takes it from Ben's sidebar and puts it back under Ada's Saved views.
  await ada.getByRole('button', { name: 'View menu' }).click();
  await ada.getByRole('menuitem', { name: 'Stop sharing' }).click();
  await ada
    .getByRole('dialog', { name: 'Stop sharing “Launch backlog”?' })
    .getByRole('button', { name: 'Stop sharing' })
    .click();
  await expect(
    ada.getByRole('list', { name: 'Saved views' }).getByRole('link', { name: 'Launch backlog' }),
  ).toBeVisible();
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('list', { name: 'Team views' })).toHaveCount(0, { timeout: 1000 });
  });
  await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
});
