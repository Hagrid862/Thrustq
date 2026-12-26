import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, test } from '../support/fixtures';
import { requestSignInEmail, signInWithCode } from '../support/flows';
import { listRow, quickCreate, runCommand } from '../support/issue-flows';
import { mailbox } from '../support/mailbox';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { newPerson } from '../support/people';
import { expectAfterPull } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// The Inbox (P7 to P11, #436): the second person comments on two issues Ada made, so Ada is told twice. She reads the
// Inbox with the keyboard only: `⌘K` to open it, `J` and `Enter` to open an issue (which marks it read), `U` to take
// that back, "Mark all as read" from `⌘K`. Ada's other device (a second browser, signed in as her) shows what she read on
// the first one after a pull. Axe runs on the list and on the empty state. A guard in Ada's page records every mouse
// event.

test('the Inbox lists what others did, marks it read from the keyboard and passes axe', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await guardAgainstMouse(ada);

  expect(await quickCreate(ada, 'Fix the login page')).toBe('ACM-1');
  await quickCreate(ada, 'Order more fuel');
  await expect(listRow(ada, 'ACM-2')).toContainText('Order more fuel');

  // Ben comments on both. Ada is subscribed to what she made, so each comment is a notification for her.
  for (const [key, text] of [
    ['ACM-1', 'Which login page?'],
    ['ACM-2', 'How much fuel?'],
  ] as const) {
    await ben.goto(`/acme-rockets/issue/${key}`);
    await expect(ben.getByRole('heading', { level: 1 })).toBeVisible();
    await ben.getByRole('textbox', { name: 'Add a comment' }).fill(text);
    await ben.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(ben.getByRole('article').getByText(text)).toBeVisible();
  }

  // The sidebar counts them after a pull, and "Go to Inbox" in `⌘K` opens the page.
  // The sidebar's link: an issue opened from a notification has an "Inbox" crumb too.
  const inbox = ada.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: /^Inbox/ });
  await expectAfterPull(ada, async () => {
    await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 2 unread$/, { timeout: 1000 });
  });
  await runCommand(ada, 'go to inbox');
  await expect(ada).toHaveURL(/\/acme-rockets\/inbox$/);
  await expect(ada.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();

  const row = (key: string, title: string) =>
    ada.getByRole('main').getByRole('group', { name: new RegExp(`commented, ${key}: ${title}, (un)?read`) });
  // Newest first: the comment on ACM-2, then the one on ACM-1; both unread.
  const rows = ada.getByRole('main').getByRole('group');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAccessibleName(/commented, ACM-2: Order more fuel, unread/);
  await expect(rows.nth(1)).toHaveAccessibleName(/commented, ACM-1: Fix the login page, unread/);
  await expect(ada.getByRole('button', { name: 'Mark all as read' })).toBeVisible();
  await expectNoSeriousAxeViolations(ada, 'Inbox: with notifications');

  // Ada's other device: a second browser of her own, signed in with a new code, with both notifications unread.
  const signIns = await mailbox.count(owner.address, { subject: /sign in/i });
  const phone = await newPerson(browser);
  await phone.page.goto('/');
  await requestSignInEmail(phone.page, owner.address);
  await signInWithCode(phone.page, owner.address, { skip: signIns });
  // The session cookie is set once the app lands in the workspace: opening the Inbox before that goes to sign-in.
  await expect(phone.page.getByRole('link', { name: /^Inbox/ })).toBeVisible();
  await phone.page.goto('/acme-rockets/inbox');
  const phoneRows = phone.page.getByRole('main').getByRole('group');
  await expect(phoneRows).toHaveCount(2);
  await expect(phone.page.getByRole('link', { name: /^Inbox/ })).toHaveAccessibleName(/^Inbox\s*, 2 unread$/);

  // `J`, `Enter`: the issue opens and the notification is read, here and in the sidebar...
  await ada.keyboard.press('j');
  await expect(rows.nth(0)).toBeFocused();
  await ada.keyboard.press('Enter');
  // At the comment it is about.
  await expect(ada).toHaveURL(/\/acme-rockets\/issue\/ACM-2#comment-[0-9a-f-]+$/);
  await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 1 unread$/);
  // ...and on the other device after it pulls (the acceptance criterion).
  await expectAfterPull(phone.page, async () => {
    await expect(phoneRows.nth(0)).toHaveAccessibleName(/commented, ACM-2: Order more fuel, read, /, { timeout: 1000 });
    await expect(phone.page.getByRole('link', { name: /^Inbox/ })).toHaveAccessibleName(/^Inbox\s*, 1 unread$/, {
      timeout: 1000,
    });
  });
  await expect(phoneRows.nth(1)).toHaveAccessibleName(/commented, ACM-1: Fix the login page, unread, /);

  // Back (`Esc`): the row is read and still the selected one. `U` makes it unread, and again read.
  await ada.keyboard.press('Escape');
  await expect(ada).toHaveURL(/\/acme-rockets\/inbox$/);
  await expect(row('ACM-2', 'Order more fuel')).toHaveAccessibleName(/, read, /);
  await expect(rows.nth(0)).toBeFocused();
  await ada.keyboard.press('u');
  await expect(rows.nth(0)).toHaveAccessibleName(/, unread, /);
  await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 2 unread$/);
  await ada.keyboard.press('u');
  await expect(rows.nth(0)).toHaveAccessibleName(/, read, /);
  await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 1 unread$/);

  // "Mark all as read" from `⌘K`: nothing is unread, the button and the count go, and the list stays.
  await runCommand(ada, 'mark all as read');
  await expect(inbox).toHaveAccessibleName('Inbox');
  await expect(ada.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expectNoSeriousAxeViolations(ada, 'Inbox: everything read');

  // Another person's Inbox has nothing in it, and says so.
  await ben.goto('/acme-rockets/inbox');
  await expect(ben.getByText("You're all caught up.")).toBeVisible();
  await expectNoSeriousAxeViolations(ben, 'Inbox: empty');

  // Nothing Ada did used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);
  await phone.context.close();
  await member.context.close();
});
