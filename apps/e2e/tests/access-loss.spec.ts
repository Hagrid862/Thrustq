import { blockSync } from '../support/connection';
import { expect, test } from '../support/fixtures';
import { createIssue, issueRow } from '../support/issue-ui';
import { ownerAndMember } from '../support/members';
import { expectAfterPull } from '../support/pull';
import { removeFromProject, removeFromWorkspace } from '../support/removal';
import { createProject } from '../support/team-project-flows';

// F15. Remove a member, seen from the removed member's open tab: success criterion 2 ("a removed member loses access
// immediately") and ADR 0002 ("access loss: the guarantee"), with no reload.

const sidebar = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Sidebar' });

/** Ada makes the private project "Roadmap" with Ben in it and an issue; Ben has the issue open. */
async function benWithAPrivateIssue(
  page: import('@playwright/test').Page,
  browser: import('@playwright/test').Browser,
) {
  const people = await ownerAndMember(page, browser);
  const ada = people.owner.page;
  const ben = people.member.page;
  await createProject(ada, {
    team: 'Acme Rockets',
    name: 'Roadmap',
    prefix: 'MAP',
    access: 'private',
    members: [people.member.address],
  });
  expect(await createIssue(ada, 'Plan the launch')).toBe('MAP-1');
  await expectAfterPull(ben, async () => {
    await expect(sidebar(ben).getByRole('link', { name: 'Roadmap , private', exact: true })).toBeVisible({
      timeout: 1000,
    });
  });
  await sidebar(ben).getByRole('link', { name: 'Roadmap , private', exact: true }).click();
  await expectAfterPull(ben, async () => {
    await expect(issueRow(ben, 'MAP-1')).toBeVisible({ timeout: 1000 });
  });
  await issueRow(ben, 'MAP-1').getByRole('link', { name: 'Plan the launch' }).click();
  await expect(ben.getByRole('heading', { level: 1, name: 'Plan the launch' })).toBeVisible();
  return people;
}

test('a member removed from a private project loses it from the open tab, without a reload', async ({
  page,
  browser,
}) => {
  const { owner, member } = await benWithAPrivateIssue(page, browser);
  const ben = member.page;
  // A mark on the page: it is gone if the page is loaded again.
  await ben.evaluate(() => {
    (window as unknown as { __sameTab: boolean }).__sameTab = true;
  });

  await removeFromProject(owner.page, 'MAP', member.address);

  // The next pull purges the project: the open issue becomes "Not found" (the same page as one that never existed),
  // and the project is gone from the sidebar.
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible({ timeout: 1000 });
  });
  await expect(sidebar(ben).getByRole('link', { name: /^Roadmap/ })).toHaveCount(0);
  await expect(sidebar(ben).getByRole('link', { name: 'Triage', exact: true })).toBeVisible();
  expect(await ben.evaluate(() => (window as unknown as { __sameTab?: boolean }).__sameTab)).toBe(true);
  await expect(ben.getByText('Plan the launch')).toHaveCount(0);

  // By address too, and the project's own page.
  await ben.goto('/acme-rockets/project/MAP');
  await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
  await member.context.close();
});

test('a change the removed member had not sent is dropped with a notice and never reaches the project', async ({
  page,
  browser,
}) => {
  const { owner, member } = await benWithAPrivateIssue(page, browser);
  const ada = owner.page;
  const ben = member.page;

  // Ben changes the status while the server cannot be reached: it waits in his queue.
  const restore = await blockSync(member.context);
  await ben.getByRole('button', { name: 'Status: Backlog' }).click();
  await ben.getByRole('dialog', { name: 'Change status' }).getByRole('option', { name: 'Done' }).click();
  await expect(ben.getByRole('button', { name: 'Status: Done' })).toBeVisible();

  // Meanwhile Ada removes him from the project.
  await removeFromProject(ada, 'MAP', member.address);

  // The server is reachable again: his change is refused, the notice names the issue, and the project is gone.
  await restore();
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible({ timeout: 1000 });
  });
  await expect(ben.getByText('Couldn’t save MAP-1: you no longer have access.').first()).toBeAttached();
  await expect(sidebar(ben).getByRole('link', { name: /^Roadmap/ })).toHaveCount(0);

  // The issue is as Ada left it.
  await ada.goto('/acme-rockets/project/MAP');
  await expect(issueRow(ada, 'MAP-1')).toHaveAccessibleName(/Backlog/);
  await member.context.close();
});

test('a member removed from the workspace is taken out of it in the open tab', async ({ page, browser }) => {
  const { owner, member } = await ownerAndMember(page, browser);
  const ben = member.page;

  await removeFromWorkspace(owner.page, member.address);

  // The next pull is answered "not found": the local copy is deleted and the person is sent to the start page, where
  // the address is no longer one that may sign in.
  await expectAfterPull(ben, async () => {
    await expect(ben.getByRole('heading', { name: 'Thrustq is invite-only for now' })).toBeVisible({ timeout: 1000 });
  });
  await expect(ben).toHaveURL(/\/(sign-in.*)?$/);
  await member.context.close();
});
