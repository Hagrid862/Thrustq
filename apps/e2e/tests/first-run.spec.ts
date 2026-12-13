import { expect, newAddress, test } from '../support/fixtures';
import { firstRun, requestSignInEmail, signInWithCode, signOut } from '../support/flows';
import { signInFrom } from '../support/mail-parse';
import { mailbox } from '../support/mailbox';

// F1. Sign in and first run, against the production images with the local mail transport.

test('the first person to sign in creates the workspace and lands on the empty Triage list', async ({ page }) => {
  const address = newAddress('ada');

  await page.goto('/');
  // Signed out, the app asks for an address (step 1).
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: 'Sign in to Thrustq' })).toBeVisible();
  await requestSignInEmail(page, address);

  // One email, with a link and a code (step 2).
  const email = await mailbox.waitFor(address);
  expect(email.subject).toBe('Sign in to Thrustq');
  expect(signInFrom(email).link).toMatch(/\/sign-in\/confirm#token=/);
  expect(await mailbox.count(address)).toBe(1);

  await signInWithCode(page, address);

  // Nobody has a workspace yet and this is the first user, so the app asks for its name (step 5).
  await expect(page.getByRole('heading', { name: 'Name your workspace' })).toBeVisible();
  await page.getByLabel('Workspace name').fill('Acme Rockets');
  await expect(page.getByText('Address like /acme-rockets, issue IDs like')).toBeVisible();
  await page.getByRole('button', { name: 'Create workspace' }).click();

  // The Triage project of the first team, empty, with the two hints (steps 6 and 7).
  await expect(page).toHaveURL(/\/acme-rockets\/project\/[A-Z]+\?first-run/);
  await expect(page.getByText('No issues yet.')).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: /^Create issue/ })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Create project' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Triage', exact: true })).toBeVisible();

  // The person is the owner of the workspace.
  const me = await (await page.request.get('/api/auth/me')).json();
  expect(me.workspace).toMatchObject({ name: 'Acme Rockets', role: 'owner' });

  // The session survives a reload: still signed in, same page.
  await page.reload();
  await expect(page.getByText('No issues yet.')).toBeVisible();
});

test('the link in the email signs in only when the button is pressed', async ({ page }) => {
  const address = newAddress('ada');
  await firstRun(page, address, 'Acme Rockets');
  await signOut(page, 'Acme Rockets');

  // A returning person: the email, then the link instead of the code.
  await requestSignInEmail(page, address);
  const { link } = signInFrom(await mailbox.waitFor(address, { skip: 1 }));
  await page.goto(link);

  // Opening the link signs nobody in (mail scanners follow links). The token is also taken out of the address.
  await expect(page.getByRole('heading', { name: 'Sign in to Thrustq' })).toBeVisible();
  await expect(page).not.toHaveURL(/token=/);
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);

  await page.getByRole('button', { name: 'Sign in' }).click();

  // Has a workspace: lands on My issues (step 3).
  await expect(page).toHaveURL(/\/acme-rockets\/my-issues/);
  await expect(page.getByRole('heading', { level: 1, name: 'My issues' })).toBeVisible();
  expect((await page.request.get('/api/auth/me')).status()).toBe(200);
});

test('a wrong code is refused inline, and the right one still works', async ({ page }) => {
  const address = newAddress('ada');
  await page.goto('/sign-in');
  await requestSignInEmail(page, address);
  const { code } = signInFrom(await mailbox.waitFor(address));
  const wrong = code === '000000' ? '111111' : '000000';

  await page.getByLabel('Sign-in code').fill(wrong);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText("That code doesn't match.")).toBeVisible();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();

  await page.getByLabel('Sign-in code').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Workspace name')).toBeVisible();
});

test('someone who is not invited gets the invite-only answer and no email', async ({ page, browser }) => {
  const owner = newAddress('ada');
  await firstRun(page, owner, 'Acme Rockets');

  // The workspace exists, so a stranger is no longer the first user (D17).
  const stranger = await (await browser.newContext()).newPage();
  const address = newAddress('stranger');
  await stranger.goto('/sign-in');
  await stranger.getByLabel('Email').fill(address);
  await stranger.getByRole('button', { name: 'Continue' }).click();
  await expect(stranger.getByRole('heading', { name: 'Thrustq is invite-only for now' })).toBeVisible();
  await mailbox.expectNone(address);
  await stranger.context().close();
});
