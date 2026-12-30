import type { Page } from '@playwright/test';
import { expectNoSeriousAxeViolations, seriousAxeFindings } from '../support/axe';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun, requestSignInEmail } from '../support/flows';
import { choose, runCommand } from '../support/issue-flows';
import { signInFrom } from '../support/mail-parse';
import { mailbox } from '../support/mailbox';

// Axe on every screen these tests visit, in both colour modes (#217). A screen is scanned when it is in the state a
// person sees it in; `expectNoSeriousAxeViolations` fails on any serious or critical finding.

/**
 * Closes the open picker with Escape and waits until it is gone and focus is back on the page. A click on the next
 * trigger before that can leave the next picker closed: the closing one is still taking the focus back.
 */
async function closePicker(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator(':focus')).toHaveCount(1);
}

/**
 * Closes the open dialog with Escape and waits until it, and its scrim, are gone. Focus returns to the button that
 * opened it, whose tooltip would cover the next one, so the focus is dropped too.
 */
async function closeDialog(page: Page): Promise<void> {
  await closePicker(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test('the sign-in screens have no serious or critical axe findings', async ({ page, browser }) => {
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sign in: email');

  const address = newAddress('ada');
  await requestSignInEmail(page, address);
  await expectNoSeriousAxeViolations(page, 'Sign in: check your email');

  const { code } = signInFrom(await mailbox.waitFor(address));
  await page.getByLabel('Sign-in code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText("That code doesn't match.")).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sign in: wrong code');

  await page.getByLabel('Sign-in code').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Workspace name')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'First run: name the workspace');
  await page.getByLabel('Workspace name').fill('Acme Rockets');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('No issues yet.')).toBeVisible();

  // A stranger, now that the workspace exists: the invite-only answer.
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto('/sign-in');
  await stranger.getByLabel('Email').fill(newAddress('stranger'));
  await stranger.getByRole('button', { name: 'Continue' }).click();
  await expect(stranger.getByRole('heading', { name: 'Thrustq is invite-only for now' })).toBeVisible();
  await expectNoSeriousAxeViolations(stranger, 'Sign in: invite-only');
  await stranger.context().close();
});

test('the page a sign-in link opens has no serious or critical axe findings', async ({ page }) => {
  const address = newAddress('ada');
  await page.goto('/sign-in');
  await requestSignInEmail(page, address);
  const { link } = signInFrom(await mailbox.waitFor(address));
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Sign in to Thrustq' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Sign in: confirm the link');
});

test('the unsubscribe page has no serious or critical axe findings in each state it shows', async ({ page }) => {
  // The page the unsubscribe link of a notification email opens (#445). It is public, and opening it changes nothing.
  // A token of the right shape that the API never signed: the page asks first, then the API says it does not know it.
  const token = `v1.00000000-0000-4000-8000-000000000000.all.commented.${'A'.repeat(43)}`;
  await page.goto(`/unsubscribe#token=${token}`);
  await expect(page.getByRole('heading', { level: 1, name: /^Stop .+\?$/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Unsubscribe: ask first');
  await page.getByRole('button', { name: 'Turn off these emails' }).click();
  await expect(page.getByRole('heading', { level: 1, name: "This link doesn't work" })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Unsubscribe: a token the API does not know');

  // The same page with no token in the address (a copied link that lost its end).
  await page.goto('/unsubscribe');
  await expect(page.getByRole('heading', { level: 1, name: "This link doesn't work" })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Unsubscribe: a link with no token');
});

test('the screens of a workspace have no serious or critical axe findings', async ({ page }) => {
  // About 40 screens in both color modes, each scanned once it stands still: 95 to 110 s on a fast runner, and a slow one
  // ran into 120 s at the last screens with no step that hung.
  test.setTimeout(240_000);
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  // The workspace is named by its slug until the first sync ends; creating anything before that is refused.
  await expect(page.getByRole('button', { name: 'Acme Rockets' }).first()).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue list: empty project');

  // Quick create, collapsed, then two issues.
  await page.getByRole('button', { name: 'Create issue' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Create issue' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Create issue: collapsed');
  await page.getByRole('button', { name: 'Add details' }).click();
  await expectNoSeriousAxeViolations(page, 'Create issue: expanded');
  await page.getByRole('textbox', { name: 'Issue title' }).fill('Fix the launch pad');
  await page.getByRole('button', { name: 'Create issue' }).last().click();
  await expect(page.getByRole('link', { name: 'Fix the launch pad' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Toast: issue created');

  await page.getByRole('button', { name: 'Create issue' }).first().click();
  await page.getByRole('textbox', { name: 'Issue title' }).fill('Order more fuel');
  await page.getByRole('textbox', { name: 'Issue title' }).press('Control+Enter');
  await expect(page.getByRole('link', { name: 'Order more fuel' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A row with two labels and an assignee (#590): the names of its cells have the most to get wrong there.
  await page.getByRole('link', { name: 'Order more fuel' }).focus();
  await choose(page, 'l', 'labels', 'bug');
  await choose(page, 'l', 'labels', 'ui');
  await page.keyboard.press('i');
  await expect(page.getByRole('button', { name: 'Labels: bug, ui' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Assignee: ada/ })).toBeVisible();

  // The list, with rows, and what opens from it.
  await expectNoSeriousAxeViolations(page, 'Issue list');
  await page
    .getByRole('button', { name: /^Status: / })
    .first()
    .click();
  await expect(page.getByRole('dialog', { name: /status/i })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Picker: status');
  await closePicker(page);
  await page
    .getByRole('button', { name: /^Assignee: / })
    .first()
    .click();
  await expect(page.getByRole('dialog', { name: /assign/i })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Picker: assignee');
  await closePicker(page);

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Filters' })).toBeVisible();
  await page.getByRole('complementary', { name: 'Filters' }).getByText('Backlog', { exact: true }).click();
  await expectNoSeriousAxeViolations(page, 'Filters panel and chips');
  // Filters v2 (#422): any or all, "is not", "No label", and the chips that read them.
  const filters = page.getByRole('complementary', { name: 'Filters' });
  await filters.getByText('Match any', { exact: true }).click();
  await filters.getByText('is not', { exact: true }).first().click();
  await filters.getByText('No label', { exact: true }).click();
  await expect(
    page.getByRole('list', { name: 'Filters' }).getByRole('button', { name: /^Status is not / }),
  ).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Filters panel: any, is not and No label');
  // The fields of #433: Creator, Due date, Created and Updated each get a section, and Cycle one with the keywords. Open
  // them all and check one value in three, so the panel is scanned with every section open and five conditions on.
  for (const section of ['Creator', 'Cycle', 'Due date', 'Created', 'Updated']) {
    await filters.getByRole('button', { name: section, exact: true }).click();
  }
  await filters.getByText('No cycle', { exact: true }).click();
  await filters.getByText('Overdue', { exact: true }).click();
  await filters.getByText('Last 7 days', { exact: true }).first().click();
  const chips = page.getByRole('list', { name: 'Filters' });
  await expect(chips.getByRole('button', { name: /^Label/ })).toBeVisible();
  // The bar shows the chips there is room for and keeps the others (cycle, due date, created) behind "+3 more filters".
  await expect(page.getByRole('button', { name: /^\+\d+ more filters?$/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Filters panel: creator, cycle, due date and created');
  // The "+n" chip: four chips in a window too narrow for them.
  await filters.getByRole('button', { name: 'Priority' }).click();
  await filters.getByText('Urgent', { exact: true }).click();
  await filters.getByRole('button', { name: 'Assignee' }).click();
  await filters.getByText('No assignee', { exact: true }).click();
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Filter/ })
    .click();
  await expect(filters).toHaveCount(0);
  const wide = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 760, height: wide.height });
  await expect(page.getByRole('button', { name: /^\+\d+ more filters?$/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Filter bar: chips and "+n"');
  await page.setViewportSize(wide);
  // Saved views (F19): "Save view" keeps the filters on screen, opens the view and puts it in the sidebar.
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page.getByRole('dialog', { name: 'Save view' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Save view: name');
  await page.getByRole('textbox', { name: 'Name' }).fill('Open work');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/acme-rockets\/views\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: 'Open work' }),
  ).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Saved view');
  await page.goBack();
  await page.getByRole('button', { name: 'Clear filters' }).click();

  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Command menu: root');
  await page.getByRole('combobox').fill('zzzz-no-such-command');
  await expectNoSeriousAxeViolations(page, 'Command menu: no results');
  // The typed word is marked in the title of the result (#460): a `<mark>` inside the option, in colour on both modes.
  await page.getByRole('combobox').fill('LAUNCH');
  await expect(page.getByRole('option', { name: /Fix the launch pad/ }).locator('mark')).toHaveText('launch');
  await expectNoSeriousAxeViolations(page, 'Command menu: highlighted results');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByText('Board', { exact: true }).click();
  await expect(page.getByRole('group', { name: /Backlog/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Board');
  await page.getByText('List', { exact: true }).click();

  // The issue view, and what it holds.
  await page.getByRole('link', { name: 'Fix the launch pad' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Activity' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue view');
  await page.getByRole('textbox', { name: 'Add a comment' }).fill('Pad 39A needs a new coat of paint.');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByRole('article').getByText('Pad 39A needs a new coat of paint.')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue view: with a comment');
  // Relations (#429): the block under the sub-issues, the command menu's step that adds one, and the blocked icon.
  await runCommand(page, 'mark as blocked by');
  await page.keyboard.type('Order more');
  await expect(page.getByRole('dialog', { name: 'Command menu' }).getByRole('option').first()).toBeVisible();
  // A nested step (#477): the chip shows the step's title, and its accessible name starts with it.
  await expect(page.getByRole('button', { name: 'Blocked by, back', exact: true })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Command menu: nested step');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('region', { name: 'Relations' }).getByRole('link', { name: /Order more fuel/ }),
  ).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue view: relations');
  // Sub-issues (#451): the block with "Add existing issue…", the command menu's picker step, then the block with a row.
  await expect(
    page.getByRole('region', { name: 'Sub-issues' }).getByRole('button', { name: 'Add existing issue…' }),
  ).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue view: sub-issues block, empty');
  await page.getByRole('button', { name: 'Add existing issue…' }).click();
  await expect(page.getByRole('combobox', { name: /Sub-issue/ })).toBeFocused();
  await page.keyboard.type('Order more');
  await expect(page.getByRole('dialog', { name: 'Command menu' }).getByRole('option').first()).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Command menu: add an existing sub-issue');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('region', { name: 'Sub-issues' }).getByRole('link', { name: /Order more fuel/ }),
  ).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue view: sub-issues block, with a sub-issue');
  await page.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue menu');
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(page.getByRole('img', { name: 'Blocked by an open issue' }).first()).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Issue list: blocked icon');

  // My issues, the settings pages and the dialogs that open from the sidebar.
  await page.goto('/acme-rockets/my-issues');
  await expect(page.getByRole('heading', { level: 1, name: 'My issues' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'My issues');
  await page.goto('/acme-rockets/settings/members');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Workspace members');
  await page.goto('/acme-rockets/settings');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Off until the connection is confirmed: a scan in the middle of its colour fade reads it as too faint.
  await expect(page.getByRole('button', { name: 'Upload picture' })).toBeEnabled();
  await expectNoSeriousAxeViolations(page, 'Workspace settings');
  await page.goto('/acme-rockets/settings/profile');
  await expect(page.getByRole('textbox', { name: 'Display name' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Profile');
  for (const [name, path] of [
    ['Teams', 'teams'],
    ['Labels', 'labels'],
    ['Templates', 'templates'],
    ['Appearance', 'appearance'],
    ['Keyboard shortcuts', 'keyboard'],
  ] as const) {
    await page.goto(`/acme-rockets/settings/${path}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expectNoSeriousAxeViolations(page, name);
  }
  // The address a page had before it moved into Settings.
  await page.goto('/acme-rockets/labels');
  await expect(page).toHaveURL(/\/acme-rockets\/settings\/labels$/);
  // API tokens (#404): empty, the form, the secret that is shown once, and the list with a token in it.
  await page.goto('/acme-rockets/settings/tokens');
  await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible();
  await expect(page.getByText('No API tokens yet.')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'API tokens: none yet');
  await page.getByRole('banner').getByRole('button', { name: 'Create token' }).click();
  const tokenDialog = page.getByRole('dialog', { name: 'Create token' });
  await expect(tokenDialog).toBeVisible();
  await tokenDialog.getByRole('textbox', { name: 'Name' }).fill('Axe walk');
  await expectNoSeriousAxeViolations(page, 'API tokens: create');
  await tokenDialog.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByRole('dialog', { name: /^Copy .Axe walk. now$/ })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'API tokens: the secret, shown once');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('table', { name: 'Your tokens' })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'API tokens: with a token');
  await page.getByRole('link', { name: 'Back to app' }).click();
  await page.getByRole('link', { name: 'Project settings of Triage' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Project settings');
  await page.getByRole('link', { name: 'Back to app' }).click();
  await page.getByRole('link', { name: 'Settings of Acme Rockets' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Team settings');

  await page.getByRole('button', { name: 'Invite people' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Invite people');
  await closeDialog(page);
  await page.getByRole('link', { name: 'Back to app' }).click();
  await page.getByRole('button', { name: 'Create team' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Create team');
  await closeDialog(page);
  await page.getByRole('button', { name: 'Create project in Acme Rockets' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Create project');
  await closeDialog(page);

  await page.goto('/acme-rockets/project/NOPE');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousAxeViolations(page, 'Not found');
});

test('the scan fails on a serious finding', async ({ page }) => {
  // The guard of the guard: a button with no name is critical, so a scan that finds nothing there is not scanning.
  await page.setContent(
    '<!doctype html><html lang="en"><title>Test</title><main><h1>Test</h1><button></button></main>',
  );
  const findings = await seriousAxeFindings(page, 'A button with no name');
  expect(findings.join('\n')).toMatch(/\[critical\] button-name on "A button with no name" \(light\)/);
  expect(findings.join('\n')).toMatch(/\[critical\] button-name on "A button with no name" \(dark\)/);
});
