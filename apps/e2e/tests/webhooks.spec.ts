import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from '../support/axe';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { guardAgainstMouse, mouseEvents } from '../support/mouse-guard';
import { twoPeople } from '../support/workspace-setup';

// The Webhooks page (#446, P12 to P14), from the keyboard, as an owner: make a webhook, copy the secret (shown once),
// send a test event, see it in the delivery log, change and rotate it, turn it off and delete it. The address is a
// public name that does not resolve here, so the test event is made, signed and recorded, and the log says it failed:
// that is the path of a real send up to the network. A real receiver is the click-through in the pull request, which
// needs a listener inside the API's container (the SSRF guard refuses every address of the host). A guard in the page
// records every mouse event; axe runs on the page, the dialogs and the log, in both colour modes.

const URL_ONE = 'https://hooks.example.test/thrustq';
const URL_TWO = 'https://hooks.example.test/other';

/** Focus the control and press it, the way a person does with `Tab` and `Enter`, without a mouse event. */
async function press(page: Page, name: string | RegExp, role: 'button' | 'menuitem' = 'button', exact = false) {
  const control = page.getByRole(role, { name, exact });
  await control.focus();
  await page.keyboard.press('Enter');
}

test('an owner makes a webhook, copies its secret, sends a test event and reads the log, from the keyboard, and passes axe', async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await expect(page.getByRole('button', { name: 'Acme Rockets' }).first()).toBeVisible();
  await guardAgainstMouse(page);

  // The page, from the workspace menu and the list of settings (owners only).
  await press(page, 'Acme Rockets', 'button', true);
  await press(page, 'Settings', 'menuitem');
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Webhooks' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/acme-rockets\/settings\/webhooks$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeVisible();
  await expect(page.getByText(/No webhooks yet\./)).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Webhooks: empty');

  // Create: the address has focus, then one event, then the button.
  await page.getByRole('banner').getByRole('button', { name: 'Create webhook' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Create webhook' })).toBeVisible();
  // The one dialog goes on to the secret, and its name changes with it.
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: 'URL' })).toBeFocused();
  await page.keyboard.type(URL_ONE);
  await dialog.getByRole('checkbox', { name: /^Issue created/ }).focus();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('checkbox', { name: /^Issue created/ })).toBeChecked();
  await expectNoSeriousAxeViolations(page, 'Webhooks: create dialog');
  await dialog.getByRole('button', { name: 'Create webhook' }).focus();
  await page.keyboard.press('Enter');

  // The secret is shown once, and Copy puts it on the clipboard.
  const secret = dialog.getByRole('textbox', { name: 'Signing secret' });
  await expect(secret).toBeVisible();
  const shown = await secret.inputValue();
  expect(shown).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
  await expectNoSeriousAxeViolations(page, 'Webhooks: the secret, shown once');
  await dialog.getByRole('button', { name: 'Copy' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
  // Escape does nothing while the secret is shown: only Done closes it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(shown)).toHaveCount(0);

  const item = page.getByRole('listitem').filter({ hasText: URL_ONE });
  await expect(item).toContainText('Whole workspace · Issue created');
  await expect(item).toContainText('On · Made by you');
  await expectNoSeriousAxeViolations(page, 'Webhooks: list');

  // A test event: queued, shown in the log as waiting, then recorded by the delivery job within about 10 seconds.
  await press(page, `Send test event to ${URL_ONE}`);
  const log = page.getByRole('table', { name: `Deliveries of ${URL_ONE}` });
  await expect(log).toBeVisible();
  await expect(log.getByRole('row').filter({ hasText: 'Test event' })).toHaveCount(1);
  await expect(log.getByRole('row').filter({ hasText: 'Test event' })).toContainText(/Failed: /, { timeout: 60_000 });
  await expect(log.getByRole('row').filter({ hasText: 'Test event' }).getByRole('button')).toHaveCount(0);
  await expectNoSeriousAxeViolations(page, 'Webhooks: delivery log');

  // Edit: the address and one more event.
  await press(page, `Edit ${URL_ONE}`);
  const edit = page.getByRole('dialog', { name: 'Edit webhook' });
  await expect(edit.getByRole('textbox', { name: 'URL' })).toHaveValue(URL_ONE);
  await edit.getByRole('textbox', { name: 'URL' }).fill(URL_TWO);
  await edit.getByRole('checkbox', { name: /^Issue moved/ }).focus();
  await page.keyboard.press('Space');
  await edit.getByRole('button', { name: 'Save' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: URL_TWO })).toContainText('Issue created, Issue moved');

  // Rotate: asks first, then shows a new secret, once.
  await press(page, `Rotate secret of ${URL_TWO}`);
  const rotate = page.getByRole('dialog');
  await expect(rotate).toContainText('stops signing at once');
  await expectNoSeriousAxeViolations(page, 'Webhooks: rotate');
  await rotate.getByRole('button', { name: 'Rotate secret' }).focus();
  await page.keyboard.press('Enter');
  const next = await rotate.getByRole('textbox', { name: 'Signing secret' }).inputValue();
  expect(next).toMatch(/^whsec_/);
  expect(next).not.toBe(shown);
  await rotate.getByRole('button', { name: 'Done' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Off and on, then delete behind its confirmation.
  await press(page, `Turn off ${URL_TWO}`);
  await expect(page.getByRole('listitem').filter({ hasText: URL_TWO })).toContainText('Off');
  await press(page, `Turn on ${URL_TWO}`);
  await expect(page.getByRole('listitem').filter({ hasText: URL_TWO })).toContainText('On · Made by you');
  await press(page, `Delete ${URL_TWO}`);
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('delivery log is deleted');
  await expectNoSeriousAxeViolations(page, 'Webhooks: delete confirmation');
  await confirm.getByRole('button', { name: 'Delete webhook' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/No webhooks yet\./)).toBeVisible();

  expect(await mouseEvents(page)).toEqual([]);
});

test('a member does not see Webhooks among the settings, and the address is Not found for them', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { member } = await twoPeople(page, browser);
  await member.page.goto('/acme-rockets/project/ACM');
  await member.page.getByRole('button', { name: 'Acme Rockets', exact: true }).click();
  await member.page.getByRole('menuitem', { name: 'Settings' }).click();
  const settings = member.page.getByRole('navigation', { name: 'Settings' });
  await expect(settings.getByRole('link', { name: 'Profile' })).toBeVisible();
  await expect(settings.getByRole('link', { name: 'Webhooks' })).toHaveCount(0);
  await member.page.goto('/acme-rockets/settings/webhooks');
  await expect(member.page.getByRole('main')).toContainText('Not found');
  await expect(member.page.getByRole('button', { name: 'Create webhook' })).toHaveCount(0);
});
