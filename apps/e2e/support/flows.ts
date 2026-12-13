import { expect, type Page } from '@playwright/test';
import { signInFrom } from './mail-parse';
import { mailbox } from './mailbox';

/** On `[SIGNIN]`: enters the address and asks for the email. Ends on "Check your email". */
export async function requestSignInEmail(page: Page, address: string): Promise<void> {
  await page.getByLabel('Email').fill(address);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
}

/** On "Check your email": types the code from the email the app just sent to `address`. */
export async function signInWithCode(page: Page, address: string, options: { skip?: number } = {}): Promise<void> {
  const { code } = signInFrom(await mailbox.waitFor(address, { subject: /sign in/i, ...options }));
  await page.getByLabel('Sign-in code').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/**
 * The first run of a new install (F1): opens the app signed out, signs in with the code and creates the workspace.
 * Ends on the empty list of the Triage project.
 */
export async function firstRun(page: Page, address: string, workspaceName: string): Promise<void> {
  await page.goto('/');
  await requestSignInEmail(page, address);
  await signInWithCode(page, address);
  await page.getByLabel('Workspace name').fill(workspaceName);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('No issues yet.')).toBeVisible();
}

/** Signs out from the workspace menu (F21). Ends on `[SIGNIN]`. */
export async function signOut(page: Page, workspaceName: string): Promise<void> {
  await page.getByRole('button', { name: workspaceName }).first().click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}
