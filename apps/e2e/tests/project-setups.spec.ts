import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { openInviteDialog, sendInvitations, signInToAccept } from '../support/invitation-flows';
import { invitationFrom } from '../support/mail-parse';
import { mailbox } from '../support/mailbox';
import { newPerson } from '../support/people';
import { expectAfterPull } from '../support/pull';
import { createProject } from '../support/team-project-flows';

// Success criterion 3 (F5): the three project setups, seen by the owner and by a member of the team.

test('a member sees the public project and the private one they were picked for, and not the private one of the owner alone', async ({
  page,
  browser,
}) => {
  const member = newAddress('member');
  await firstRun(page, newAddress('ada'), 'Acme Rockets');

  // A member of the team: invited to its Triage project, which makes them a member of the team (F2 step 3).
  await openInviteDialog(page, 'Invite people to Acme Rockets Triage');
  await sendInvitations(page, [member]);
  const person = await newPerson(browser);
  const them = person.page;
  await them.goto(invitationFrom(await mailbox.waitFor(member, { subject: /invited you/ })).link);
  await signInToAccept(them, member);
  await them.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(them).toHaveURL(/\/acme-rockets\/project\/ACM$/);

  // The owner makes the three setups while the member has the app open.
  await createProject(page, { team: 'Acme Rockets', name: 'Website', prefix: 'SITE' });
  await createProject(page, {
    team: 'Acme Rockets',
    name: 'Roadmap',
    prefix: 'MAP',
    access: 'private',
    members: [member],
  });
  await createProject(page, { team: 'Acme Rockets', name: 'Finance', prefix: 'FIN', access: 'private' });

  // The owner sees all of them, and the private ones are marked.
  const owners = page.getByRole('navigation', { name: 'Sidebar' }).getByRole('list', { name: 'Acme Rockets' });
  for (const name of ['Website', 'Roadmap , private', 'Finance , private']) {
    await expect(owners.getByRole('link', { name, exact: true })).toBeVisible();
  }

  // The member gets the public one (whole team) and the one they were picked for, after a pull and without a reload,
  // and never the private one of the owner alone.
  const theirs = them.getByRole('navigation', { name: 'Sidebar' }).getByRole('list', { name: 'Acme Rockets' });
  await expectAfterPull(them, async () => {
    await expect(theirs.getByRole('link', { name: 'Website', exact: true })).toBeVisible({ timeout: 1000 });
    await expect(theirs.getByRole('link', { name: 'Roadmap , private', exact: true })).toBeVisible({ timeout: 1000 });
  });
  await expect(theirs.getByRole('link', { name: /^Finance/ })).toHaveCount(0);

  // Not by its address either: it looks like a page that does not exist.
  await them.goto('/acme-rockets/project/FIN');
  await expect(them.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
  await person.context.close();
});
