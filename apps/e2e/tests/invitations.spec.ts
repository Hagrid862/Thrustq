import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { copyInvitationLink, openInviteDialog, sendInvitations, signInToAccept } from '../support/invitation-flows';
import { invitationFrom, signInFrom } from '../support/mail-parse';
import { mailbox } from '../support/mailbox';
import { newPerson } from '../support/people';
import { Steps } from '../support/steps';
import { createProject } from '../support/team-project-flows';

// F2. Invite people and F3. Accept an invitation, with the owner and the invited person in two browsers.

const sidebar = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Sidebar' });

test('an owner invites someone who never used Thrustq to a project, and they see it in under 2 minutes', async ({
  page,
  browser,
}) => {
  // Success criterion 4. Set up before the clock starts: a workspace with a private project to invite to, and another
  // private project the invited person must not get.
  const owner = newAddress('ada');
  const guest = newAddress('new-person');
  await firstRun(page, owner, 'Acme Rockets');
  await createProject(page, { team: 'Acme Rockets', name: 'Secret', prefix: 'SEC', access: 'private' });
  await createProject(page, { team: 'Acme Rockets', name: 'Roadmap', prefix: 'MAP', access: 'private' });
  const person = await newPerson(browser);

  // The path, one entry per thing a person does. A longer path fails this test, and the names say which step grew.
  const steps = new Steps();
  await steps.step('owner: open Invite people', async () => openInviteDialog(page, 'Invite people to Roadmap'));
  const dialog = page.getByRole('dialog', { name: 'Invite people to Roadmap' });
  await steps.step('owner: type the address', async () => dialog.getByLabel('Email addresses').fill(guest));
  await steps.step('owner: press Send invitation', async () =>
    dialog.getByRole('button', { name: 'Send invitation' }).click(),
  );
  await expect(dialog).toBeHidden();
  const invitation = invitationFrom(await mailbox.waitFor(guest, { subject: /invited you/ }));

  const them = person.page;
  await steps.step('invited: open the link in the email', async () => them.goto(invitation.link));
  await expect(them.getByRole('heading', { name: 'Join Acme Rockets' })).toBeVisible();
  await steps.step('invited: press Sign in to accept', async () =>
    them.getByRole('link', { name: 'Sign in to accept' }).click(),
  );
  await steps.step('invited: type the address', async () => them.getByLabel('Email').fill(guest));
  await steps.step('invited: press Continue', async () => them.getByRole('button', { name: 'Continue' }).click());
  const { code } = signInFrom(await mailbox.waitFor(guest, { subject: /sign in/i }));
  await steps.step('invited: type the code from the email', async () => them.getByLabel('Sign-in code').fill(code));
  await steps.step('invited: press Sign in', async () => them.getByRole('button', { name: 'Sign in' }).click());
  await steps.step('invited: press Accept invitation', async () =>
    them.getByRole('button', { name: 'Accept invitation' }).click(),
  );

  // They see the project they were invited to, and the time is up.
  await expect(them).toHaveURL(/\/acme-rockets\/project\/MAP$/);
  await expect(them.getByRole('main').getByText('No issues yet.')).toBeVisible();
  const elapsedSeconds = Math.round(steps.elapsedMs / 1000);
  test.info().annotations.push({ type: 'invitation path', description: `${steps.count} steps, ${elapsedSeconds} s` });
  expect(steps.count, steps.names.join('\n')).toBeLessThanOrEqual(10);
  expect(steps.elapsedMs).toBeLessThan(120_000);

  // What they got is the project and the team's public Triage project, and nothing else (F2 step 3).
  const team = sidebar(them).getByRole('list', { name: 'Acme Rockets' });
  await expect(team.getByRole('link', { name: 'Roadmap , private', exact: true })).toBeVisible();
  await expect(team.getByRole('link', { name: 'Triage', exact: true })).toBeVisible();
  await expect(team.getByRole('link', { name: /^Secret/ })).toHaveCount(0);
  await them.goto('/acme-rockets/project/SEC');
  await expect(them.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
  await person.context.close();
});

test('an invitation by email appears as pending for the owner, and is used up by accepting it', async ({
  page,
  browser,
}) => {
  const guest = newAddress('guest');
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await openInviteDialog(page, 'Invite people to Acme Rockets Triage');
  await sendInvitations(page, [guest]);

  // Pending in the member list of the workspace, with where it leads and when it expires.
  await page.goto('/acme-rockets/settings/members');
  const pending = page.getByRole('list', { name: 'Pending invitations' });
  await expect(pending.getByText(guest)).toBeVisible();
  await expect(pending.getByText(/Triage · Expires /)).toBeVisible();

  const person = await newPerson(browser);
  const them = person.page;
  await them.goto(invitationFrom(await mailbox.waitFor(guest, { subject: /invited you/ })).link);
  await signInToAccept(them, guest);
  await them.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(them).toHaveURL(/\/acme-rockets\/project\/ACM$/);

  // The owner's member list gets the new member through sync, without reloading the page. The pending list is not
  // synced (it asks the server when the page opens), so it is gone on the next visit.
  await expect(page.getByText(guest).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('list', { name: 'Pending invitations' })).toHaveCount(0);

  // The link works once: opening it again, signed in as a member, leads on to My issues.
  await them.goto(invitationFrom(await mailbox.waitFor(guest, { subject: /invited you/ })).link);
  await expect(them).toHaveURL(/\/acme-rockets\/my-issues$/);
  await person.context.close();
});

test('an email invitation works only for the address it was sent to', async ({ page, browser }) => {
  const invited = newAddress('invited');
  const other = newAddress('other');
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await openInviteDialog(page, 'Invite people to Acme Rockets Triage');
  await sendInvitations(page, [invited]);
  const { link } = invitationFrom(await mailbox.waitFor(invited, { subject: /invited you/ }));

  // Someone else opens the link and tries to sign in with their own address: no email, invite-only (D18).
  const person = await newPerson(browser);
  await person.page.goto(link);
  await person.page.getByRole('link', { name: 'Sign in to accept' }).click();
  await person.page.getByLabel('Email').fill(other);
  await person.page.getByRole('button', { name: 'Continue' }).click();
  await expect(person.page.getByRole('heading', { name: 'Thrustq is invite-only for now' })).toBeVisible();
  await mailbox.expectNone(other);
  await person.context.close();
});

test('an invitation link works once, for whoever signs in with it', async ({ page, browser }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createProject(page, { team: 'Acme Rockets', name: 'Website', prefix: 'SITE' });
  await openInviteDialog(page, 'Invite people to Website');
  const link = await copyInvitationLink(page);

  // Pending for the owner as a link.
  await page.goto('/acme-rockets/settings/members');
  const pending = page.getByRole('list', { name: 'Pending invitations' });
  await expect(pending.getByText('Invitation link')).toBeVisible();
  await expect(pending.getByText(/Website · Expires /)).toBeVisible();

  // The first person to use it gets in, whatever their address.
  const first = await newPerson(browser);
  const address = newAddress('first');
  await first.page.goto(link);
  await expect(first.page.getByRole('heading', { name: 'Join Acme Rockets' })).toBeVisible();
  await signInToAccept(first.page, address);
  await first.page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(first.page).toHaveURL(/\/acme-rockets\/project\/SITE$/);
  await expect(first.page.getByRole('main').getByText('No issues yet.')).toBeVisible();

  // The next one finds it used up: not even an invitation to sign in for.
  const second = await newPerson(browser);
  await second.page.goto(link);
  await expect(second.page.getByRole('heading', { name: "This invitation can't be used" })).toBeVisible();
  await expect(second.page.getByText('This link was already used.')).toBeVisible();
  await first.context.close();
  await second.context.close();
});

test('a revoked invitation can no longer be accepted', async ({ page, browser }) => {
  const guest = newAddress('guest');
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await openInviteDialog(page, 'Invite people to Acme Rockets Triage');
  await sendInvitations(page, [guest]);
  const { link } = invitationFrom(await mailbox.waitFor(guest, { subject: /invited you/ }));

  await page.goto('/acme-rockets/settings/members');
  await page.getByRole('button', { name: `More for ${guest}` }).click();
  await page.getByRole('menuitem', { name: `Revoke ${guest}` }).click();
  await expect(page.getByText(`Revoked ${guest}`).first()).toBeAttached();

  const person = await newPerson(browser);
  await person.page.goto(link);
  await expect(person.page.getByRole('heading', { name: "This invitation can't be used" })).toBeVisible();
  await expect(person.page.getByText('The owner withdrew this invitation.')).toBeVisible();
  await person.context.close();
});
