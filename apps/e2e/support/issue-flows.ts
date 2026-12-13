import { expect, type Locator, type Page } from '@playwright/test';

/** The row of an issue in a list, by its ID (`ACM-1`). */
export const listRow = (page: Page, id: string) =>
  page.getByRole('main').getByRole('group', { name: new RegExp(`^${id}:`) });

/** The pickers, by the name of their dialog (F8). */
export const pickers = {
  status: 'Change status',
  priority: 'Change priority',
  assignee: 'Assign to',
  labels: 'Add labels',
} as const;

/**
 * Keyboard: `C`, the title, `Enter` (F7). Answers the ID the app shows in its toast. The dialog is closed again when
 * this returns, so the next key goes to the page.
 */
export async function quickCreate(page: Page, title: string): Promise<string> {
  await pressUntilOpen(page, 'c', page.getByRole('dialog', { name: 'Create issue' }));
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  const created = page.getByText(/^[A-Z]+-\d+ created$/).first();
  await expect(created).toBeAttached();
  return ((await created.textContent()) ?? '').replace(' created', '');
}

/**
 * Keyboard: moves the selection with `J` and `K` until the row of `id` is the selected one (it has `aria-current`).
 * Looks before each key (which way is the row from the selected one?), so it neither presses before the list listens
 * nor past the row.
 */
export async function selectIssue(page: Page, id: string): Promise<void> {
  const row = listRow(page, id);
  const rows = page.getByRole('main').locator('[data-selection-item]');
  await expect(row).toBeVisible();
  await expect(async () => {
    if ((await row.getAttribute('aria-current')) !== 'true') {
      const labels = await rows.evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') ?? ''));
      const target = labels.findIndex((label) => label.startsWith(`${id}:`));
      const current = await rows.evaluateAll((items) =>
        items.findIndex((item) => item.getAttribute('aria-current') === 'true'),
      );
      await page.keyboard.press(current > target && current !== -1 ? 'k' : 'j');
    }
    await expect(row).toHaveAttribute('aria-current', 'true', { timeout: 500 });
  }).toPass({ intervals: [100, 250, 500], timeout: 8_000 });
}

/**
 * Presses `key` until `target` is open. A page that has just loaded takes a moment to listen for shortcuts, and a key
 * pressed before that is lost; looking before each press means it is never pressed into the opened dialog.
 */
export async function pressUntilOpen(page: Page, key: string, target: Locator): Promise<void> {
  await expect(async () => {
    if (!(await target.isVisible())) await page.keyboard.press(key);
    await expect(target).toBeVisible({ timeout: 500 });
  }).toPass({ intervals: [100, 250, 500], timeout: 10_000 });
}

/** Keyboard: `⌘K` (`Ctrl K`, the app takes the Windows user agent of the test browser) and a wait for the input. */
export async function openCommandMenu(page: Page): Promise<Locator> {
  const menu = page.getByRole('dialog', { name: 'Command menu' });
  await pressUntilOpen(page, 'Control+k', menu);
  await expect(menu.getByRole('combobox')).toBeFocused();
  return menu;
}

/** Keyboard: opens the command menu, types `query` and presses `Enter` on the first result. */
export async function runCommand(page: Page, query: string): Promise<void> {
  const menu = await openCommandMenu(page);
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  // The menu closes, or goes on in a step: the caller asserts on what comes next.
  void menu;
}

/**
 * Keyboard (F8): with an issue selected, `key` opens its picker, `query` filters it and `Enter` applies the first
 * match. Ends with the picker closed. `S` status, `P` priority, `A` assignee, `L` labels.
 */
export async function choose(page: Page, key: 's' | 'p' | 'a' | 'l', picker: keyof typeof pickers, query: string) {
  const dialog = page.getByRole('dialog', { name: pickers[picker] });
  await pressUntilOpen(page, key, dialog);
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(query);
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Enter');
  if (picker === 'labels') await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

/** The card of an issue on the board. */
export const boardCard = (page: Page, id: string) =>
  page.getByRole('main').getByRole('listitem', { name: new RegExp(`^${id}:`) });

/** Keyboard (board): arrow keys until the card of `id` is the selected one. Looks before each key. */
export async function selectCard(page: Page, id: string): Promise<void> {
  const card = boardCard(page, id);
  await expect(card).toBeVisible();
  await expect(async () => {
    if ((await card.getAttribute('data-selected')) === null) await page.keyboard.press('ArrowDown');
    await expect(card).toHaveAttribute('data-selected', '', { timeout: 500 });
  }).toPass({ intervals: [100, 250, 500], timeout: 5_000 });
}

/**
 * Keyboard (board): `Space` picks the selected card up, `→` moves it over the next status `steps` times, `Space`
 * drops it. The app says each step in a live region, which this reads.
 */
export async function dropCardRight(page: Page, id: string, steps: number, status: string): Promise<void> {
  const live = page.getByRole('main').getByRole('status');
  await page.keyboard.press('Space');
  await expect(live).toHaveText(new RegExp(`Picked up ${id}`));
  for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(live).toHaveText(new RegExp(`Moved ${id} to ${status}`));
}
