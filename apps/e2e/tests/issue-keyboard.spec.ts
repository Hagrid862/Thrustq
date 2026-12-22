import { expect, test } from '../support/fixtures';
import {
  boardCard,
  choose,
  dropCardRight,
  listRow,
  openCommandMenu,
  quickCreate,
  runCommand,
  selectCard,
  selectIssue,
} from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { createProject } from '../support/team-project-flows';
import { twoPeople } from '../support/workspace-setup';

// Success criterion 5: every Must issue action works without a mouse. Ada does all of it with the keyboard, while
// Ben, in a browser of his own, sees each change after a pull. A guard in Ada's page records every mouse event.

test('every Must issue action works from the keyboard, and the second person sees each change', async ({
  page,
  browser,
}) => {
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  // The admin screens may need the mouse (criterion 5): the second project is made before the guard starts.
  await createProject(ada, { team: 'Acme Rockets', name: 'Website', prefix: 'WEB' });
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await guardAgainstMouse(ada);

  // F7, quick create: `C`, a title, `Enter`. The issue is in the list at once, with its ID in a toast.
  expect(await quickCreate(ada, 'Fix the login page')).toBe('ACM-1');
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(/Backlog, No priority, unassigned/);

  // F6, the full form from the keyboard: `C`, a title, `⇧Enter` for the details (focus goes to the description), `⌘Enter`.
  await ada.keyboard.press('c');
  await ada.keyboard.type('Add dark mode');
  await ada.keyboard.press('Shift+Enter');
  await expect(ada.getByRole('textbox', { name: 'Description' })).toBeFocused();
  await ada.keyboard.type('Follow the system setting.');
  await ada.keyboard.press('Control+Enter');
  await expect(ada.getByRole('dialog')).toBeHidden();
  await expect(listRow(ada, 'ACM-2')).toBeVisible();

  // F8, inline edits on the selected row: `S`, `P`, `A`, `L`.
  await selectIssue(ada, 'ACM-1');
  await choose(ada, 's', 'status', 'todo');
  await selectIssue(ada, 'ACM-1');
  await choose(ada, 'p', 'priority', 'high');
  await selectIssue(ada, 'ACM-1');
  await choose(ada, 'a', 'assignee', 'ben');
  await selectIssue(ada, 'ACM-1');
  await choose(ada, 'l', 'labels', 'bug');
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(/Todo, High, assigned to ben-/);
  // `I` assigns to yourself.
  await selectIssue(ada, 'ACM-2');
  await ada.keyboard.press('i');
  await expect(listRow(ada, 'ACM-2')).toHaveAccessibleName(/assigned to ada-/);

  // The second person sees all of it after a pull, without a reload.
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-1')).toHaveAccessibleName(/Todo, High, assigned to ben-/, { timeout: 1000 });
    await expect(listRow(ben, 'ACM-2')).toHaveAccessibleName(/assigned to ada-/, { timeout: 1000 });
    // In here too: `bug` is a new label, so its `issue.add_label` is queued once the server has made the label, which
    // can be after the changes above reached Ben.
    await expect(listRow(ben, 'ACM-1').getByRole('button', { name: 'Labels: bug' })).toBeVisible({ timeout: 1000 });
  });

  // F13, comment: open the issue (`Enter`), `⌘K` → Comment, write, `⌘Enter`.
  await selectIssue(ada, 'ACM-1');
  await ada.keyboard.press('Enter');
  await expect(ada.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await runCommand(ada, 'comment');
  await expect(ada.getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
  await ada.keyboard.type('Ben, can you take this?');
  await ada.keyboard.press('Control+Enter');
  await expect(ada.getByRole('article').getByText('Ben, can you take this?')).toBeVisible();
  await expect(ada.getByRole('textbox', { name: 'Add a comment' })).toHaveValue('');
  await ben.goto('/acme-rockets/issue/ACM-1');
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('article').getByText('Ben, can you take this?')).toBeVisible({ timeout: 1000 });
  });

  // `Esc` goes back to the list, and the issue is still the selected one (F9 step 3).
  await ada.keyboard.press('Escape');
  await ada.keyboard.press('Escape');
  await expect(ada).toHaveURL(/\/acme-rockets\/project\/ACM$/);
  await expect(listRow(ada, 'ACM-1')).toBeVisible();

  // F9, the board from the keyboard: `⌘K` → Switch to board, the arrows, `Space` to pick up and drop.
  await runCommand(ada, 'switch to board');
  await expect(ada.getByRole('radio', { name: 'Board' })).toBeChecked();
  await selectCard(ada, 'ACM-2');
  await dropCardRight(ada, 'ACM-2', 2, 'In Progress');
  await expect(boardCard(ada, 'ACM-2')).toBeVisible();
  await ben.goto('/acme-rockets/project/ACM');
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-2')).toHaveAccessibleName(/In Progress/, { timeout: 1000 });
  });

  // F14, move to another project, from the selected card: `⌘K` → Move to project → Website → confirm.
  await selectCard(ada, 'ACM-2');
  await runCommand(ada, 'move');
  await ada.keyboard.type('Website');
  await ada.keyboard.press('Enter');
  const confirm = ada.getByRole('dialog', { name: 'Move ACM-2 to Website?' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Move issue' })).toBeFocused();
  await ada.keyboard.press('Enter');
  await expect(confirm).toBeHidden();
  await expect(boardCard(ada, 'ACM-2')).toHaveCount(0);

  // The second person finds it in Website with a new ID, and the old ID still opens it (success criterion 8).
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-2')).toHaveCount(0, { timeout: 1000 });
  });
  await ben.goto('/acme-rockets/issue/ACM-2');
  await expect(ben).toHaveURL(/\/acme-rockets\/issue\/WEB-1$/);
  await expect(ben.getByRole('heading', { level: 1, name: 'Add dark mode' })).toBeVisible();

  // Nothing above used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);
  await openCommandMenu(ada);
  await member.context.close();
});

test('the mouse guard sees a click, so an empty list means something', async ({ page }) => {
  await page.goto('/sign-in');
  await guardAgainstMouse(page);
  await page.keyboard.press('Tab');
  expect(await mouseEvents(page)).toEqual([]);
  await page.getByLabel('Email').click();
  expect((await mouseEvents(page)).sort()).toEqual(['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']);
});
