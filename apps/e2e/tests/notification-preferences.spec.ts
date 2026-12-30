import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, test } from '../support/fixtures';
import { quickCreate, runCommand } from '../support/issue-flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { pullAndWait } from '../support/pull';
import { twoPeople } from '../support/workspace-setup';

// Subscribe and the notification preferences (P7, P11, #442). Ada made an issue, so she is subscribed to it. She opens
// "Notifications" from the workspace menu with the keyboard and turns the in-app switch of new comments off (their
// email switch is off by default, so both are off). Ben comments: after a pull Ada has no unread notification, and
// when she turns the switch back on there is still none, so the server made nothing (not just the Inbox hiding it).
// Then she unsubscribes in the issue header and subscribes again from `⌘K`, each time with Ben commenting in between.
// A guard in Ada's page records every mouse event.

/** Waits until the app has sent what the person changed: the next push to the API that the server accepted. */
const sent = (page: Page) =>
  page.waitForResponse((response) => response.url().includes('/api/sync/push') && response.ok());

async function comment(ben: Page, key: string, text: string) {
  await ben.goto(`/acme-rockets/issue/${key}`);
  await expect(ben.getByRole('heading', { level: 1 })).toBeVisible();
  await ben.getByRole('textbox', { name: 'Add a comment' }).fill(text);
  await ben.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(ben.getByRole('article').getByText(text)).toBeVisible();
}

/** The switch "In-app" or "Email" of one type, by the name of the type's group. */
const switchOf = (page: Page, type: string, name: 'In-app' | 'Email') =>
  page.getByRole('group', { name: type }).getByRole('switch', { name });

/** Presses a switch with the keyboard and waits until the change has reached the server. */
async function press(page: Page, type: string, name: 'In-app' | 'Email') {
  const field = switchOf(page, type, name);
  const pushed = sent(page);
  await field.focus();
  await page.keyboard.press('Space');
  await pushed;
}

/** From a page of the app to the notification settings, with the keyboard. */
async function openNotifications(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Acme Rockets', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Settings' }).focus();
  await page.keyboard.press('Enter');
  // The list of settings takes the focus as it comes in: only then does the focus stay where the test puts it.
  await expect(page.getByRole('link', { name: 'Back to app' })).toBeFocused();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Notifications' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/acme-rockets\/settings\/notifications$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
}

/** Leaves the settings with the keyboard: the Inbox and its unread count are in the app's sidebar. */
async function backToApp(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Back to app' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/acme-rockets\/project\/ACM$/);
}

test('subscribing and the notification switches decide who is told, from the keyboard, and pass axe', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const { owner, member } = await twoPeople(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await ada.goto('/acme-rockets/project/ACM');
  await expect(ada.getByText('No issues yet.')).toBeVisible();
  await guardAgainstMouse(ada);
  expect(await quickCreate(ada, 'Fix the login page')).toBe('ACM-1');
  const inbox = ada.getByRole('link', { name: /^Inbox/ });

  // The page, from the workspace menu: the trigger, "Settings", then "Notifications" in the list of settings (no mouse).
  await openNotifications(ada);

  // The defaults of P11: in-app on everywhere, email on for assigned and mentioned only.
  await expect(ada.getByRole('switch')).toHaveCount(18);
  await expect(switchOf(ada, 'Assigned to you', 'Email')).toBeChecked();
  await expect(switchOf(ada, 'New comments', 'In-app')).toBeChecked();
  await expect(switchOf(ada, 'New comments', 'Email')).not.toBeChecked();
  await expectNoSeriousAxeViolations(ada, 'Notifications: defaults');

  // Comments in-app off (email is off already) and Mentions email off, from the keyboard.
  await press(ada, 'New comments', 'In-app');
  await press(ada, 'Mentions', 'Email');
  await expect(switchOf(ada, 'New comments', 'In-app')).not.toBeChecked();
  await expect(switchOf(ada, 'Mentions', 'Email')).not.toBeChecked();
  await expectNoSeriousAxeViolations(ada, 'Notifications: some off');

  // Ben comments; Ada pulls it. Nothing for her, and still nothing when the switch is back on: none was made.
  await comment(ben, 'ACM-1', 'First comment');
  await pullAndWait(ada);
  await backToApp(ada);
  await expect(inbox).toHaveAccessibleName('Inbox');
  await openNotifications(ada);
  await press(ada, 'New comments', 'In-app');
  await expect(switchOf(ada, 'New comments', 'In-app')).toBeChecked();
  await pullAndWait(ada);
  await backToApp(ada);
  await expect(inbox).toHaveAccessibleName('Inbox');

  // With it on, the next comment is told: exactly one, so the first one made none.
  await comment(ben, 'ACM-1', 'Second comment');
  await expect(async () => {
    await pullAndWait(ada);
    await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 1 unread$/, { timeout: 500 });
  }).toPass({ intervals: [250, 500, 1000], timeout: 20_000 });

  // `⌘K` → the Inbox, `J` and `Enter` open the issue (client navigation: the guard stays in the page).
  await runCommand(ada, 'go to inbox');
  await expect(ada).toHaveURL(/\/acme-rockets\/inbox$/);
  const row = ada.getByRole('main').getByRole('group');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAccessibleName(/commented, ACM-1: Fix the login page, unread/);
  // A page that has just loaded takes a moment to listen for `J`: press it until the row has focus.
  await expect(async () => {
    if (!(await row.evaluate((node) => node === document.activeElement))) await ada.keyboard.press('j');
    await expect(row).toBeFocused({ timeout: 500 });
  }).toPass({ intervals: [100, 250, 500], timeout: 10_000 });
  await ada.keyboard.press('Enter');
  await expect(ada).toHaveURL(/\/acme-rockets\/issue\/ACM-1#comment-[0-9a-f-]+$/);
  await expect(inbox).toHaveAccessibleName('Inbox');

  // Ada made the issue, so the header says "Unsubscribe". She presses it with the keyboard.
  const unsubscribe = ada.getByRole('button', { name: 'Unsubscribe' });
  await expect(unsubscribe).toBeVisible();
  await expect(ada.getByRole('button', { name: 'Subscribe', exact: true })).toHaveCount(0);
  await expectNoSeriousAxeViolations(ada, 'Issue view: subscribed');
  const unsubscribed = sent(ada);
  await unsubscribe.focus();
  await ada.keyboard.press('Enter');
  await unsubscribed;
  await expect(ada.getByRole('button', { name: 'Subscribe', exact: true })).toBeFocused();
  await expectNoSeriousAxeViolations(ada, 'Issue view: unsubscribed');

  // A manual unsubscribe wins: Ben's comment tells her nothing.
  await comment(ben, 'ACM-1', 'Third comment');
  await pullAndWait(ada);
  await expect(inbox).toHaveAccessibleName('Inbox');

  // `⌘K` → Subscribe: the header says so, and the next comment is told.
  const subscribed = sent(ada);
  await runCommand(ada, 'subscribe');
  await subscribed;
  await expect(ada.getByRole('button', { name: 'Unsubscribe' })).toBeVisible();
  await comment(ben, 'ACM-1', 'Fourth comment');
  await expect(async () => {
    await pullAndWait(ada);
    await expect(inbox).toHaveAccessibleName(/^Inbox\s*, 1 unread$/, { timeout: 500 });
  }).toPass({ intervals: [250, 500, 1000], timeout: 20_000 });

  // Nothing Ada did used a mouse.
  expect(await mouseEvents(ada)).toEqual([]);

  // The choices are saved: after a reload the page shows them, and Ben's page shows his own defaults.
  await ada.goto('/acme-rockets/settings/notifications');
  await expect(switchOf(ada, 'Mentions', 'Email')).not.toBeChecked();
  await expect(switchOf(ada, 'New comments', 'In-app')).toBeChecked();
  await expect(switchOf(ada, 'Assigned to you', 'Email')).toBeChecked();
  await ben.goto('/acme-rockets/settings/notifications');
  await expect(switchOf(ben, 'Mentions', 'Email')).toBeChecked();
  await expectNoSeriousAxeViolations(ben, 'Notifications: another person');

  await member.context.close();
});
