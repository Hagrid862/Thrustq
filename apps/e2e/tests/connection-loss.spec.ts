import {
  blockSync,
  expectQueued,
  expectSynced,
  goOffline,
  goOnline,
  holdQueueWrites,
  syncState,
} from '../support/connection';
import { expect, test } from '../support/fixtures';
import { createIssue, issueRow, setIssueStatus, setStatus } from '../support/issue-ui';
import { ownerAndMember } from '../support/members';
import { expectAfterPull, pull, pullAndWait } from '../support/pull';

// F17 and success criterion 9: a dropped connection, a refresh and a closed tab lose no change. Ben works, Ada
// looks at the same project in a browser of her own and sees his changes only once they have reached the server.

test('Ben works through a dropped connection and every change reaches Ada when it is back', async ({
  page,
  browser,
}) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ada = owner.page;
  const ben = member.page;
  expect(await createIssue(ada, 'Fix the login page')).toBe('ACM-1');
  await expectAfterPull(ben, async () => {
    await expect(issueRow(ben, 'ACM-1')).toBeVisible({ timeout: 1000 });
  });
  await expectSynced(ben);

  // Ben has the issue open when the connection drops: a calm line says so, and nothing blocks (step 1). The work is on
  // the page he is on (a reload while offline is tested in offline-reload.spec.ts).
  await issueRow(ben, 'ACM-1').getByRole('link', { name: 'Fix the login page' }).click();
  await expect(ben.getByRole('heading', { level: 1, name: 'Fix the login page' })).toBeVisible();
  await goOffline(member.context);
  await expect(syncState(ben)).toContainText('Offline, changes will sync');

  // Ben keeps working with his copy (step 2): a status, a comment, a new issue with a temporary ID.
  await setIssueStatus(ben, 'Backlog', 'In Progress');
  await ben.getByRole('textbox', { name: 'Add a comment' }).fill('Working on it from the train.');
  await ben.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(ben.getByRole('article').getByText('Working on it from the train.')).toBeVisible();
  expect(await createIssue(ben, 'Write the release notes', { key: true })).toBe('ACM-?');
  await expect(syncState(ben)).toContainText('Offline, changes will sync');

  // Nothing has reached the server: Ada, after a pull, sees none of it.
  await pullAndWait(ada);
  await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Backlog/);
  await expect(issueRow(ada, 'ACM-2')).toHaveCount(0);

  // The connection is back (step 3): the queue syncs in order and the line goes away.
  await goOnline(member.context);
  await expectSynced(ben);
  await expect(syncState(ben)).not.toContainText('Offline');

  // Ada has all three, and the temporary ID became a real one.
  await expectAfterPull(ada, async () => {
    await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/In Progress/, { timeout: 1000 });
    await expect(issueRow(ada, 'ACM-2')).toHaveAccessibleName(/Write the release notes/, { timeout: 1000 });
  });
  await ben.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Triage' }).click();
  await expect(issueRow(ben, 'ACM-2')).toBeVisible();
  await expect(issueRow(ben, 'ACM-?')).toHaveCount(0);
  await expect(ben.getByText('ACM-?')).toHaveCount(0);
  await issueRow(ada, 'ACM-1').getByRole('link', { name: 'Fix the login page' }).click();
  await expectAfterPull(ada, async () => {
    await expect(ada.getByRole('article').getByText('Working on it from the train.')).toBeVisible({ timeout: 1000 });
  });
  // Each change is in the issue's Activity with who made it (success criterion 9).
  await expect(ada.getByRole('region', { name: 'Activity' })).toContainText(member.address);
  await member.context.close();
});

test('a refresh loses no change: what the server has not got yet is still there, and still goes out', async ({
  page,
  browser,
}) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await createIssue(ada, 'Fix the login page');
  await expectAfterPull(ben, async () => {
    await expect(issueRow(ben, 'ACM-1')).toBeVisible({ timeout: 1000 });
  });

  // The page loads, but the server cannot be reached: Ben's change waits in the queue.
  const restore = await blockSync(member.context);
  await setStatus(ben, 'ACM-1', 'Backlog', 'Todo');
  await expect(syncState(ben)).toContainText('Offline, changes will sync');
  await expectQueued(ben, 1);

  // A refresh while it waits: the change is still on the page, from the copy on this device.
  await ben.reload();
  await expect(issueRow(ben, 'ACM-1')).toHaveAccessibleName(/Todo/);
  await pullAndWait(ada);
  await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Backlog/);

  // The server is reachable again, and the change goes out from the new page.
  await restore();
  await pull(ben);
  await expectSynced(ben);
  await expectAfterPull(ada, async () => {
    await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Todo/, { timeout: 1000 });
  });
  await member.context.close();
});

test('a reload right after a change keeps it, also when it is not written to the queue yet', async ({
  page,
  browser,
}) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ada = owner.page;
  const ben = member.page;
  await createIssue(ada, 'Fix the login page');
  await expectAfterPull(ben, async () => {
    await expect(issueRow(ben, 'ACM-1')).toBeVisible({ timeout: 1000 });
  });
  await expectSynced(ben);

  const restore = await blockSync(member.context);
  await holdQueueWrites(ben);
  await setStatus(ben, 'ACM-1', 'Backlog', 'Todo');
  await ben.reload();

  await expect(issueRow(ben, 'ACM-1')).toHaveAccessibleName(/Todo/);
  await expectQueued(ben, 1);
  await restore();
  await pull(ben);
  await expectSynced(ben);
  await expectAfterPull(ada, async () => {
    await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Todo/, { timeout: 1000 });
  });
  await member.context.close();
});

test('a closed tab loses no change: the queue is there when the app is opened again', async ({ page, browser }) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ada = owner.page;
  await createIssue(ada, 'Fix the login page');
  await expectAfterPull(member.page, async () => {
    await expect(issueRow(member.page, 'ACM-1')).toBeVisible({ timeout: 1000 });
  });

  const restore = await blockSync(member.context);
  await setStatus(member.page, 'ACM-1', 'Backlog', 'In Review');
  expect(await createIssue(member.page, 'Write the release notes')).toBe('ACM-?');
  await expect(syncState(member.page)).toContainText('Offline, changes will sync');

  await expectQueued(member.page, 2);

  // Ben closes the tab with both changes unsent, and opens the app again in a new one.
  await member.page.close();
  const tab = await member.context.newPage();
  await tab.goto('/acme-rockets/project/ACM');
  await expect(issueRow(tab, 'ACM-1')).toHaveAccessibleName(/In Review/);
  await expect(issueRow(tab, 'ACM-?')).toHaveAccessibleName(/Write the release notes/);
  await pullAndWait(ada);
  await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Backlog/);

  // Reachable again: both go out, and Ada has them.
  await restore();
  await pull(tab);
  await expectSynced(tab);
  await expectAfterPull(ada, async () => {
    await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/In Review/, { timeout: 1000 });
    await expect(issueRow(ada, 'ACM-2')).toHaveAccessibleName(/Write the release notes/, { timeout: 1000 });
  });
  await member.context.close();
});
