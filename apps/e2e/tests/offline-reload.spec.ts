import { expectSynced, goOffline, goOnline, syncState } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun, signOut } from '../support/flows';
import { createIssue, issueRow, setStatus } from '../support/issue-ui';
import { ownerAndMember } from '../support/members';
import { expectAfterPull } from '../support/pull';
import { expectShellKept, readShell, watchCspViolations } from '../support/shell';

// #457: a reload or a new tab while offline opens the app from the shell the service worker kept, and the list from
// the local copy. The page of the test is Ada's; Ben is the one who loses the connection.

test('a reload while offline opens the app and the list, and the changes made offline sync when it is back', async ({
  page,
  browser,
}) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ada = owner.page;
  const ben = member.page;
  const violations = watchCspViolations(ben);
  await createIssue(ada, 'Fix the login page');
  await expectAfterPull(ben, async () => {
    await expect(issueRow(ben, 'ACM-1')).toBeVisible({ timeout: 1000 });
  });
  await expectSynced(ben);
  // The page has not been reloaded since Ben's first visit: what the worker kept, the page told it.
  await expectShellKept(ben);

  // The connection drops, and Ben changes the issue on the page he has open.
  await goOffline(member.context);
  await expect(syncState(ben)).toContainText('Offline, changes will sync');
  await setStatus(ben, 'ACM-1', 'Backlog', 'Todo');

  // He reloads: the app opens from the kept shell, and the list from the copy, change included.
  await ben.reload();
  await expect(ben.getByRole('main')).toBeVisible();
  await expect(issueRow(ben, 'ACM-1')).toHaveAccessibleName(/Todo/);
  await expect(issueRow(ben, 'ACM-1')).toHaveAccessibleName(/Fix the login page/);
  expect(await ben.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  // The connection is back: the change goes out, and Ada has it.
  await goOnline(member.context);
  await expectSynced(ben);
  await expectAfterPull(ada, async () => {
    await expect(issueRow(ada, 'ACM-1')).toHaveAccessibleName(/Todo/, { timeout: 1000 });
  });
  expect(violations).toEqual([]);
  await member.context.close();
});

test('a new tab opens the app while offline too', async ({ page, browser }) => {
  const { member } = await ownerAndMember(page, browser);
  const ben = member.page;
  await expectSynced(ben);
  await expectShellKept(ben);
  const violations = watchCspViolations(ben);

  await goOffline(member.context);
  const tab = await member.context.newPage();
  watchCspViolations(tab);
  await tab.goto('/acme-rockets/project/ACM');
  await expect(tab.getByRole('main')).toBeVisible();
  await expect(tab.getByRole('banner').getByRole('button', { name: 'Create issue' })).toBeVisible();
  expect(violations).toEqual([]);
  await member.context.close();
});

test('the worker keeps pages and built files, never an answer of the API', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await expectShellKept(page);
  await page.reload();
  await expectShellKept(page);

  const shell = await readShell(page);
  // One cache, named after the build.
  expect(shell).toHaveLength(1);
  const urls = shell[0]?.urls ?? [];
  expect(urls).toContain(page.url());
  for (const url of urls) {
    const { pathname } = new URL(url);
    expect(pathname.startsWith('/_next/static/') || pathname.startsWith('/acme-rockets/'), url).toBe(true);
  }
});

test('signing out deletes the kept app: offline, the address no longer opens', async ({ page, context }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await expectShellKept(page);
  const address = page.url();

  await signOut(page, 'Acme Rockets');
  expect(await readShell(page)).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  await goOffline(context);
  const tab = await context.newPage();
  await expect(tab.goto(address)).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
  await goOnline(context);
});
