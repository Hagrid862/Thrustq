import type { Browser } from '@playwright/test';
import { expect, type Page } from '@playwright/test';
import { newAddress } from './fixtures';
import { firstRun } from './flows';
import { openInviteDialog, sendInvitations, signInToAccept } from './invitation-flows';
import { invitationFrom } from './mail-parse';
import { mailbox } from './mailbox';
import { newPerson, type Person } from './people';

export type TwoPeople = {
  owner: { page: Page; address: string };
  member: Person & { address: string };
};

/**
 * Two people in one workspace, each in a browser of their own: the owner (the page of the test) made the workspace
 * "Acme Rockets", and the member joined its team by an invitation to its Triage project. Both are on the Triage list.
 */
export async function twoPeople(page: Page, browser: Browser): Promise<TwoPeople> {
  const address = newAddress('ada');
  const memberAddress = newAddress('ben');
  await firstRun(page, address, 'Acme Rockets');
  await openInviteDialog(page, 'Invite people to Acme Rockets Triage');
  await sendInvitations(page, [memberAddress]);
  const member = await newPerson(browser);
  await member.page.goto(invitationFrom(await mailbox.waitFor(memberAddress, { subject: /invited you/ })).link);
  await signInToAccept(member.page, memberAddress);
  await member.page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(member.page).toHaveURL(/\/acme-rockets\/project\/ACM$/);
  return { owner: { page, address }, member: { ...member, address: memberAddress } };
}
