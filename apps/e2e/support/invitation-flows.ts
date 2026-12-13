import { expect, type Page } from '@playwright/test';
import { requestSignInEmail, signInWithCode } from './flows';
import { appUrl } from './stack';

/** The owner's "Invite people" at the bottom of the sidebar (F2): the dialog is scoped to the page shown. */
export async function openInviteDialog(page: Page, title: string) {
  await page.getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Sends invitation emails to `addresses` from the dialog `openInviteDialog` opened. */
export async function sendInvitations(page: Page, addresses: string[]): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email addresses').fill(addresses.join(', '));
  await dialog.getByRole('button', { name: /^Send (\d+ invitations?|invitation)$/ }).click();
  await expect(page.getByText(/^(Invitation sent to |\d+ invitations sent)/).first()).toBeAttached();
  await expect(dialog).toBeHidden();
}

/** "Copy invitation link" in the open dialog; answers the link the app put on the clipboard. */
export async function copyInvitationLink(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: appUrl });
  // The browser only lets a page that has focus write to the clipboard.
  await page.bringToFront();
  await page.getByRole('dialog').getByRole('button', { name: 'Copy invitation link' }).click();
  await expect(page.getByText('Invitation link copied').first()).toBeAttached();
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(read, { message: 'the invitation link on the clipboard' }).toMatch(/\/invite#token=\S+$/);
  return read();
}

/**
 * F3 as someone who is signed out: on the invitation page, "Sign in to accept", then the sign-in (the email, then
 * the code) with `address`, back on the invitation page.
 */
export async function signInToAccept(page: Page, address: string): Promise<void> {
  await page.getByRole('link', { name: 'Sign in to accept' }).click();
  await requestSignInEmail(page, address);
  await signInWithCode(page, address);
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toBeVisible();
}
