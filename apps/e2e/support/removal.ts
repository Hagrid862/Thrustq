import { expect, type Page } from '@playwright/test';

/**
 * F15 from a private project's settings: the member's "⋯" menu, "Remove", and the confirmation, which says what
 * they lose. Ends on the settings page with the member gone from the list.
 */
export async function removeFromProject(page: Page, prefix: string, address: string): Promise<void> {
  await page.goto(`/acme-rockets/project/${prefix}/settings`);
  await page.getByRole('button', { name: `More for ${address}` }).click();
  await page.getByRole('menuitem', { name: `Remove ${address}` }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`${address} will lose access to`);
  await dialog.getByRole('button', { name: `Remove ${address}` }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('list', { name: 'Project members' })).toHaveCount(0);
}

/** F15 from the workspace's member list. */
export async function removeFromWorkspace(page: Page, address: string): Promise<void> {
  await page.goto('/acme-rockets/settings/members');
  await page.getByRole('button', { name: `More for ${address}` }).click();
  await page.getByRole('menuitem', { name: `Remove ${address}` }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`${address} will lose access to this workspace.`);
  await dialog.getByRole('button', { name: `Remove ${address}` }).click();
  await expect(dialog).toBeHidden();
}
