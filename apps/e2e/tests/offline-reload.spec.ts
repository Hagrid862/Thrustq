import { expectQueued, expectSynced, goOffline, goOnline, syncState } from '../support/connection';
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
  await expectQueued(ben, 1);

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

test('a new tab opens the page that was kept while offline too', async ({ page, browser }) => {
  const { member } = await ownerAndMember(page, browser);
  const ben = member.page;
  // The project's name comes with the first pull, and the sync line is quiet once that pull is written to the device.
  // The line alone says nothing here: it is quiet before sync has started too, and then the new tab finds no copy.
  await expect(ben.getByRole('banner')).toContainText('Triage');
  await expectSynced(ben);
  await expectShellKept(ben);
  const kept = ben.url();
  expect(kept).toMatch(/\/acme-rockets\/project\/ACM$/);
  const violations = watchCspViolations(ben);

  await goOffline(member.context);
  const tab = await member.context.newPage();
  watchCspViolations(tab);
  await tab.goto(kept);
  // The page of the address itself, from the kept copy: the project's list, not another page of the app.
  await expect(tab).toHaveURL(kept);
  await expect(tab.getByRole('banner')).toContainText('Triage');
  await expect(tab.getByRole('heading', { level: 1, name: 'My issues' })).toHaveCount(0);
  await expect(tab.getByRole('banner').getByRole('button', { name: 'Create issue' })).toBeVisible();
  expect(violations).toEqual([]);
  await member.context.close();
});

test('an address never opened goes to the kept start page while offline, so the address matches the page', async ({
  page,
  browser,
}) => {
  const { member } = await ownerAndMember(page, browser);
  const ben = member.page;
  // The worker is in charge of Ben's first page before he leaves it. A load that starts while the worker is still
  // activating can end up with no controller at all, and stays so until the next load.
  await expectShellKept(ben);
  // Ben opens the start page with a full load, so the worker keeps it. The inbox was never loaded in this browser.
  await ben.goto('/acme-rockets/my-issues');
  await expect(ben.getByRole('heading', { level: 1, name: 'My issues' })).toBeVisible();
  await expectSynced(ben);
  await expectShellKept(ben);
  const violations = watchCspViolations(ben);
  const urls = (await readShell(ben)).flatMap((cache) => cache.urls);
  expect(urls.some((url) => url.endsWith('/acme-rockets/inbox'))).toBe(false);

  await goOffline(member.context);
  const tab = await member.context.newPage();
  watchCspViolations(tab);
  await tab.goto('/acme-rockets/inbox');
  // The worker answers with a redirect, and the redirected load is answered from the kept copy.
  await expect(tab).toHaveURL(/\/acme-rockets\/my-issues$/);
  await expect(tab.getByRole('heading', { level: 1, name: 'My issues' })).toBeVisible();
  await expect(tab).toHaveTitle('My issues · Thrustq');
  // Another workspace's address gets nothing of this one: the load fails.
  await expect(tab.goto('/other-workspace/inbox')).rejects.toThrow(/net::ERR_/);
  expect(violations).toEqual([]);
  await member.context.close();
});

test('a long text is formatted by the parser worker the shell kept, offline too', async ({ page, context }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  // The button, not the words alone: until the session is confirmed they are a line that a click does nothing with.
  await page.getByRole('button', { name: 'Add a description…' }).click();
  // Too long for the page to parse for want of a worker (`lib/markdown/trees.ts`), so only the worker can format it.
  await page.getByRole('textbox', { name: 'Description' }).fill(`**marker** ${'word '.repeat(5_000)}`);
  // Leaving the field saves it.
  await page.keyboard.press('Escape');
  const marker = page.getByRole('main').locator('strong', { hasText: 'marker' });
  await expect(marker).toBeVisible();
  await expectSynced(page);
  await expectShellKept(page);

  // The worker controls this load, so the parser's script is answered from what it kept. The hashes go first: a text
  // the page knows as quick it parses itself.
  await goOffline(context);
  await page.evaluate(() => localStorage.removeItem('thrustq-quick-markdown'));
  await page.reload();
  await expect(marker).toBeVisible({ timeout: 20_000 });
  await goOnline(context);
});

test('the worker keeps pages and built files, never an answer of the API', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await expectShellKept(page);
  await page.reload();
  await expectShellKept(page);

  // The worker is told which files the parser of long texts loads, as the bundler of this build names them.
  const script = await (await page.request.get('/sw.js')).text();
  expect(script).toMatch(/"workerFiles":\["static\/chunks\/turbopack-worker-/);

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
