import { expectReadyForChanges } from '../support/connection';
import { expect, test } from '../support/fixtures';
import { boardCard, listRow } from '../support/issue-flows';
import { expectAfterPull } from '../support/pull';
import { createProject } from '../support/team-project-flows';
import { twoPeople } from '../support/workspace-setup';

// The issue loop of two people with the mouse (F6, F8, F9, F13, F14): Ada creates, assigns, changes status on the
// list and the board, and moves the issue; Ben comments. Each sees the other's change after a pull, without a reload.

test('two people create, assign, comment, change status on list and board, and move an issue', async ({
  page,
  browser,
}) => {
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await createProject(ada, { team: 'Acme Rockets', name: 'Website', prefix: 'WEB' });
  await ada.goto('/acme-rockets/project/ACM');
  await expectReadyForChanges(ada);

  // F6, the full form: title and description, then Create issue.
  await ada.getByRole('banner').getByRole('button', { name: 'Create issue' }).click();
  const form = ada.getByRole('dialog', { name: 'Create issue' });
  await form.getByRole('textbox', { name: 'Issue title' }).fill('Fix the login page');
  await form.getByRole('button', { name: 'Add details' }).click();
  await form.getByRole('textbox', { name: 'Description' }).fill('The button does nothing on Safari.');
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(form).toBeHidden();
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(/Fix the login page, Backlog, No priority, unassigned/);

  // F8, assign by clicking the assignee cell and the person.
  await listRow(ada, 'ACM-1').getByRole('button', { name: 'Assignee: Unassigned' }).click();
  await ada.getByRole('dialog', { name: 'Assign to' }).getByRole('option', { name: member.address }).click();
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(new RegExp(`assigned to ${member.address}`));

  // Ben has it after a pull, assigned to him, and his sidebar counts it as new (F16).
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-1')).toHaveAccessibleName(new RegExp(`assigned to ${member.address}`), {
      timeout: 1000,
    });
  });
  await expect(ben.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: /My issues/ })).toContainText(
    '1',
  );

  // F13, Ben opens it and comments: the box, the text, the Comment button.
  await listRow(ben, 'ACM-1').getByRole('link', { name: 'Fix the login page' }).click();
  await expect(ben.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await ben.getByRole('textbox', { name: 'Add a comment' }).fill('On it.');
  await ben.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(ben.getByRole('article').getByText('On it.')).toBeVisible();

  // Ada opens the issue and sees the comment after a pull.
  await listRow(ada, 'ACM-1').getByRole('link', { name: 'Fix the login page' }).click();
  await expect(ada.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await expectAfterPull(ada, async () => {
    await expect(ada.getByRole('article').getByText('On it.')).toBeVisible({ timeout: 1000 });
  });
  // The description Ada wrote is there for Ben too.
  await expect(ben.getByText('The button does nothing on Safari.')).toBeVisible();

  // F8, status on the list: back to the list, the status cell, "In Progress".
  await ada.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Triage' }).click();
  await listRow(ada, 'ACM-1').getByRole('button', { name: 'Status: Backlog' }).click();
  await ada.getByRole('dialog', { name: 'Change status' }).getByRole('option', { name: 'In Progress' }).click();
  await expect(listRow(ada, 'ACM-1')).toHaveAccessibleName(/In Progress/);
  await ben.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Triage' }).click();
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-1')).toHaveAccessibleName(/In Progress/, { timeout: 1000 });
  });

  // F9, the board: the view switch, then a drag to the next column.
  await ada.getByRole('radiogroup', { name: 'View' }).getByTitle('Board').click();
  await expect(ada.getByRole('radio', { name: 'Board' })).toBeChecked();
  const card = boardCard(ada, 'ACM-1');
  await expect(card).toBeVisible();
  await card.dragTo(ada.getByRole('group', { name: /^In Review/ }));
  await expect(boardCard(ada, 'ACM-1')).toBeVisible();
  await expect(ada.getByRole('group', { name: /^In Review/ }).getByRole('listitem', { name: /^ACM-1:/ })).toBeVisible();
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-1')).toHaveAccessibleName(/In Review/, { timeout: 1000 });
  });

  // F14, move to Website with the command menu and the confirmation. New ID, and the old one still opens it.
  await boardCard(ada, 'ACM-1').click();
  await expect(ada.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await ada.getByRole('button', { name: 'More' }).click();
  await ada.getByRole('menuitem', { name: /Move to project/ }).click();
  await ada.getByRole('menuitem', { name: 'Website' }).click();
  await ada.getByRole('dialog', { name: 'Move ACM-1 to Website?' }).getByRole('button', { name: 'Move issue' }).click();
  await expect(ada).toHaveURL(/\/acme-rockets\/issue\/WEB-1$/);
  await expectAfterPull(ben, async () => {
    await expect(listRow(ben, 'ACM-1')).toHaveCount(0, { timeout: 1000 });
  });
  await ben.goto('/acme-rockets/issue/ACM-1');
  await expect(ben).toHaveURL(/\/acme-rockets\/issue\/WEB-1$/);
  await expect(ben.getByRole('article').getByText('On it.')).toBeVisible();
  await member.context.close();
});
