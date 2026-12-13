import { expect, type Page } from '@playwright/test';
import { expectAfterPull } from './pull';

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Sidebar' });

/**
 * F4: "+" next to Teams, a name and (when the proposal is not wanted) a prefix. Ends on the Triage list of the new
 * team, which the app opens.
 */
export async function createTeam(page: Page, { name, prefix }: { name: string; prefix?: string }): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'Create team' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create team' });
  await dialog.getByLabel('Team name').fill(name);
  if (prefix) await dialog.getByLabel('Prefix').fill(prefix);
  await dialog.getByRole('button', { name: 'Create team' }).click();
  await expect(dialog).toBeHidden();
}

/**
 * F5: "+" next to the team's projects, then the form. `members` are addresses of team members to put in a private
 * project; nobody is "owner alone". Ends on the empty list of the new project.
 */
export async function createProject(
  page: Page,
  options: { team: string; name: string; prefix?: string; access?: 'public' | 'private'; members?: string[] },
): Promise<void> {
  await sidebar(page)
    .getByRole('button', { name: `Create project in ${options.team}` })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Create project' });
  await dialog.getByLabel('Project name').fill(options.name);
  if (options.prefix) await dialog.getByLabel('Prefix').fill(options.prefix);
  if (options.access === 'private') {
    await dialog.getByRole('radiogroup', { name: 'Access' }).getByText('Private', { exact: true }).click();
    for (const address of options.members ?? []) {
      // A person who joined a moment ago is in this copy after the next pull.
      const box = dialog.getByRole('checkbox', { name: new RegExp(address) });
      await expectAfterPull(page, async () => expect(box).toBeVisible({ timeout: 1000 }));
      await box.check();
    }
  }
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('main').getByText('No issues yet.')).toBeVisible();
}
