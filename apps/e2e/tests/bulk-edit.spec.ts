import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import {
  boardCard,
  choose,
  listRow,
  pressUntilOpen,
  quickCreate,
  runCommand,
  selectCard,
  selectIssue,
} from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';

// Bulk edit (#453, P16) from the keyboard alone, in the list and on the board: `X`, `Shift+J`, `⌘A`, `S P A L I`, the command
// menu and `Esc`, with the bar and the selected rows checked with axe.

const bar = (page: Page) => page.locator('[data-bulk-bar]');

test('several issues are selected and changed together from the keyboard, in the list and on the board', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await expect(page.getByRole('button', { name: 'Acme Rockets' }).first()).toBeVisible();
  await guardAgainstMouse(page);

  const titles = ['Order fuel', 'Paint the nose', 'Check the pad', 'Hire a pilot'];
  const [first, second, third, fourth] = ['ACM-1', 'ACM-2', 'ACM-3', 'ACM-4'] as const;
  for (const [index, title] of titles.entries()) {
    // `quickCreate` answers the ID of the toast it finds, which is an older one's when the toasts stack: wait for the row.
    await quickCreate(page, title);
    await expect(listRow(page, `ACM-${index + 1}`)).toBeVisible();
  }
  // The list shows the newest first: the fourth issue is on top, the first at the bottom.
  const picked = [fourth, third, second];

  // The list: `X` marks the selected issue, `Shift+J` extends, and the bar counts them.
  await selectIssue(page, fourth);
  await page.keyboard.press('x');
  await page.keyboard.press('Shift+J');
  await page.keyboard.press('Shift+J');
  await expect(bar(page).getByText('3 selected')).toBeVisible();
  for (const id of picked) await expect(listRow(page, id)).toHaveAccessibleName(/, selected$/);
  await expect(listRow(page, first)).not.toHaveAccessibleName(/selected/);
  await expectNoSeriousAxeViolations(page, 'Issue list: three issues selected');

  // `S` changes the status of all three, as one step.
  await choose(page, 's', 'status', 'progress');
  for (const id of picked) await expect(listRow(page, id)).toHaveAccessibleName(/In Progress/);
  await expect(listRow(page, first)).not.toHaveAccessibleName(/In Progress/);
  await expect(bar(page).getByText('3 selected')).toBeVisible();

  // `I` assigns the three to you, the command menu sets their priority; the picker names how many it changes.
  await page.keyboard.press('i');
  for (const id of picked) await expect(listRow(page, id)).toHaveAccessibleName(/assigned to ada-/);
  await runCommand(page, 'priority');
  await expect(page.getByPlaceholder('Change priority…')).toBeVisible();
  await page.keyboard.type('urgent');
  await page.keyboard.press('Enter');
  for (const id of picked) await expect(listRow(page, id)).toHaveAccessibleName(/Urgent/);
  await pressUntilOpen(page, 'p', page.getByRole('dialog', { name: 'Change priority of 3 issues' }));
  await expectNoSeriousAxeViolations(page, 'Picker: priority of three issues');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // `Esc` clears the selection, and the rows are plain again.
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(listRow(page, fourth)).not.toHaveAccessibleName(/selected/);

  // `⌘A` selects everything that is shown.
  await page.keyboard.press('Control+a');
  await expect(bar(page).getByText('4 selected')).toBeVisible();
  await page.keyboard.press('Escape');

  // The board: the arrows and `X`, then a change moves the cards together.
  await runCommand(page, 'switch to board');
  await expect(page.getByRole('radio', { name: 'Board' })).toBeChecked();
  // The first issue is alone in Backlog, the three others are In Progress: `→` goes to the first card of that column.
  await selectCard(page, first);
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowRight');
  await expect(bar(page).getByText('1 selected')).toBeVisible();
  await page.keyboard.press('x');
  await expect(bar(page).getByText('2 selected')).toBeVisible();
  await expect(boardCard(page, first)).toHaveAccessibleName(/, selected$/);
  await expect(boardCard(page, fourth)).toHaveAccessibleName(/, selected$/);
  await expectNoSeriousAxeViolations(page, 'Board: two cards selected');
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);

  // Nothing above used a mouse.
  expect(await mouseEvents(page)).toEqual([]);
});
