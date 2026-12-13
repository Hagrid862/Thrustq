import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { createProject, createTeam } from '../support/team-project-flows';

// F4. Create a team and F5. Create a project, as the owner of a fresh workspace.

const sidebar = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Sidebar' });

test.beforeEach(async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
});

test('the owner creates a team with the prefix proposed from its name, and it opens on its Triage project', async ({
  page,
}) => {
  await sidebar(page).getByRole('button', { name: 'Create team' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create team' });

  // The prefix follows the name (F4 step 1), with what it will lead to.
  await dialog.getByLabel('Team name').fill('Web Platform');
  await expect(dialog.getByLabel('Prefix')).toHaveValue('WEB');
  await expect(
    dialog.getByText("Starts every issue ID in the Triage project, like WEB-1. Can't be changed later."),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Create team' }).click();

  // The team is in the sidebar with its Triage project, and the person is on it (step 3).
  await expect(page).toHaveURL(/\/acme-rockets\/project\/WEB$/);
  await expect(page.getByRole('main').getByText('No issues yet.')).toBeVisible();
  const team = sidebar(page).getByRole('list', { name: 'Web Platform' });
  await expect(team.getByRole('link', { name: 'Triage', exact: true })).toHaveAttribute('aria-current', 'page');

  // It is stored on the server, not only shown: a reload keeps it.
  await page.reload();
  await expect(sidebar(page).getByRole('list', { name: 'Web Platform' })).toBeVisible();
});

test('a team needs a name, and a prefix used by another team is refused with a free one to use', async ({ page }) => {
  await createTeam(page, { name: 'Web Platform' });

  await sidebar(page).getByRole('button', { name: 'Create team' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create team' });

  // Nothing typed: Create stays disabled (F4 alternatives), and nothing was created.
  await expect(dialog.getByRole('button', { name: 'Create team' })).toHaveAttribute('aria-disabled', 'true');

  // "Website" proposes WEB, which the first team has (D4).
  await dialog.getByLabel('Team name').fill('Website');
  await dialog.getByRole('button', { name: 'Create team' }).click();
  await expect(dialog.getByText('WEB is already used by Web Platform.')).toBeVisible();
  await expect(dialog).toBeVisible();

  // The suggestion is a prefix of letters that is free; using it fixes the form.
  await dialog.getByRole('button', { name: /^Use [A-Z]+$/ }).click();
  const prefix = await dialog.getByLabel('Prefix').inputValue();
  expect(prefix).toMatch(/^[A-Z]{2,5}$/);
  expect(prefix).not.toBe('WEB');
  await dialog.getByRole('button', { name: 'Create team' }).click();
  await expect(page).toHaveURL(new RegExp(`/acme-rockets/project/${prefix}$`));
  await expect(sidebar(page).getByRole('list', { name: 'Website' })).toBeVisible();
});

test('the owner creates a public project and a private one for the owner alone, under their team', async ({ page }) => {
  await createProject(page, { team: 'Acme Rockets', name: 'Website', prefix: 'SITE' });
  await expect(page).toHaveURL(/\/acme-rockets\/project\/SITE$/);
  await expect(page.getByRole('main').getByText('No issues yet.')).toBeVisible();

  // Private, nobody picked: "Owner alone" (D20).
  await createProject(page, { team: 'Acme Rockets', name: 'Roadmap', prefix: 'MAP', access: 'private' });
  await expect(page).toHaveURL(/\/acme-rockets\/project\/MAP$/);

  // Both are in the sidebar under the team, with the Triage project that came with it. The private one says so.
  const team = sidebar(page).getByRole('list', { name: 'Acme Rockets' });
  await expect(team.getByRole('link', { name: 'Triage', exact: true })).toBeVisible();
  await expect(team.getByRole('link', { name: 'Website', exact: true })).toBeVisible();
  await expect(team.getByRole('link', { name: 'Roadmap , private', exact: true })).toBeVisible();
});

test('a project prefix is proposed from the name, and one that is taken is refused', async ({ page }) => {
  await createProject(page, { team: 'Acme Rockets', name: 'Website', prefix: 'SITE' });

  await sidebar(page).getByRole('button', { name: 'Create project in Acme Rockets' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create project' });
  await dialog.getByLabel('Project name').fill('Site Builder');
  await expect(dialog.getByLabel('Prefix')).toHaveValue('SIT');
  await dialog.getByLabel('Prefix').fill('SITE');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog.getByText('SITE is already used by Website.')).toBeVisible();

  await dialog.getByRole('button', { name: /^Use [A-Z]+$/ }).click();
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog).toBeHidden();
  await expect(sidebar(page).getByRole('link', { name: 'Site Builder', exact: true })).toBeVisible();
});
