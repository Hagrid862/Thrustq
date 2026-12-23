import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, test } from '../support/fixtures';
import { pressUntilOpen } from '../support/issue-flows';
import { createIssue } from '../support/issue-ui';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { expectAfterPull } from '../support/pull';
import { createProject } from '../support/team-project-flows';
import { twoPeople } from '../support/workspace-setup';

// The `@` picker of the Markdown editor (P8, P9, #438). Ada writes with the keyboard only: `@`, a few letters, `Enter`
// puts `[@Name](mention:<id>)` in her comment, and once posted it is a chip with Ben's current name; Ben is told. The
// list holds only the people who can see the issue: in a private project that is Ada alone, so Ben, who is in the team
// but not in the project, is never offered. In the create dialog `Esc` closes the list and not the dialog. Axe runs on
// the open list and on the chip. A guard in Ada's page records every mouse event.

test('@ lists only who can see the issue, writes the mention with the keyboard and shows it as a chip', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;

  // A page that has just loaded takes no changes until the session is confirmed. The sidebar shows when it does:
  // creating a project needs that (and a connection), and its button is disabled until then.
  const readyForChanges = () =>
    expect(ada.getByRole('button', { name: 'Create project in Acme Rockets' })).toBeEnabled();

  // Set up with the mouse before the guard: a public issue in Triage, and a private project that only Ada is in.
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await readyForChanges();
  expect(await createIssue(ada, 'Fix the login page')).toBe('ACM-1');
  await createProject(ada, { team: 'Acme Rockets', name: 'Roadmap', prefix: 'MAP', access: 'private' });
  // `createIssue` reads the first toast on the page: a fresh page, so it reads its own.
  await ada.reload();
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await readyForChanges();
  expect(await createIssue(ada, 'Plan the launch')).toBe('MAP-1');

  const list = ada.getByRole('listbox', { name: 'People' });
  const options = list.getByRole('option');
  const text = ada.getByRole('textbox', { name: 'Add a comment' });
  // A page that has just loaded shows the copy kept on the device, read-only until the session is confirmed: a key
  // typed before that goes nowhere, so wait for the field before typing.
  const focusComment = async () => {
    await expect(text).toBeEditable();
    await text.focus();
  };

  // The public issue: both of them are offered.
  await ada.goto('/acme-rockets/issue/ACM-1');
  await expect(ada.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await guardAgainstMouse(ada);
  await focusComment();
  await ada.keyboard.type('Hi @');
  await expect(list).toBeVisible();
  await expect(options).toHaveCount(2);
  // The pattern: the field is the combobox, the list is its popup, the active option is `aria-activedescendant`.
  const field = ada.getByRole('combobox', { name: 'Add a comment' });
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  await expect(field).toHaveAttribute('aria-controls', (await list.getAttribute('id')) ?? '');
  await expect(field).toHaveAttribute('aria-activedescendant', (await options.first().getAttribute('id')) ?? '');
  await expect(field).toBeFocused();
  await expectNoSeriousAxeViolations(ada, 'Issue: @ picker open');

  // Letters narrow it; `Enter` writes the mention and the caret goes on after it.
  await ada.keyboard.type('ben');
  await expect(options).toHaveCount(1);
  await ada.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(text).toHaveValue(
    new RegExp(`^Hi \\[@${member.address.replace(/[.+]/g, '\\$&')}\\]\\(mention:[0-9a-f-]{36}\\) $`),
  );
  await ada.keyboard.type('can you look?');
  await ada.keyboard.press('Control+Enter');

  // The comment shows a chip with the name, not the Markdown.
  const comment = ada.getByRole('article').filter({ hasText: 'can you look?' });
  await expect(comment).toContainText(`Hi @${member.address} can you look?`);
  await expect(comment).not.toContainText('mention:');
  await expectNoSeriousAxeViolations(ada, 'Issue: a comment with a mention chip');

  // Ben is told, and the mention is in his Inbox.
  await expectAfterPull(ben, async () => {
    await ben.goto('/acme-rockets/inbox');
    await expect(
      ben.getByRole('main').getByRole('group', { name: /mentioned you, ACM-1: Fix the login page, unread/ }),
    ).toBeVisible({ timeout: 1000 });
  });

  // The private project: only Ada can see it, so Ben is not offered, however he is typed.
  await ada.goto('/acme-rockets/issue/MAP-1');
  await expect(ada.getByRole('heading', { level: 1, name: 'Plan the launch' })).toBeVisible();
  await guardAgainstMouse(ada);
  await focusComment();
  await ada.keyboard.type('@');
  await expect(options).toHaveCount(1);
  await ada.keyboard.type('ben');
  await expect(list).toBeHidden();
  await expect(text).toHaveValue('@ben');

  // The create dialog: `Esc` closes the list only; the next `Esc` is the dialog's own question.
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByRole('main').getByText('Fix the login page')).toBeVisible();
  await guardAgainstMouse(ada);
  const dialog = ada.getByRole('dialog', { name: 'Create issue' });
  await pressUntilOpen(ada, 'c', dialog);
  await dialog.getByRole('button', { name: /^Add details/ }).focus();
  await ada.keyboard.press('Enter');
  await dialog.getByRole('textbox', { name: 'Description' }).focus();
  await ada.keyboard.type('Ask @');
  await expect(list).toBeVisible();
  await expect(options).toHaveCount(2);
  await expectNoSeriousAxeViolations(ada, 'Create issue: @ picker open', { include: '[role="dialog"]' });
  await ada.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(ada.getByRole('alertdialog')).toHaveCount(0);
  await ada.keyboard.press('Escape');
  await expect(ada.getByRole('alertdialog', { name: 'Discard this issue?' })).toBeVisible();

  // Nothing Ada did in the three steps used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);
  await member.context.close();
});
