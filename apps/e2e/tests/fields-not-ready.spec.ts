import type { Locator, Page } from '@playwright/test';
import { expectReadyForChanges, expectSynced } from '../support/connection';
import { expect, newAddress, test } from '../support/fixtures';
import { firstRun } from '../support/flows';
import { pressUntilOpen } from '../support/issue-flows';
import { createIssue } from '../support/issue-ui';

// The fields of an issue after a page load, before the session is confirmed (#659): they say they are not ready, and
// the line that says it never moves the page, so whatever is pressed next is what gets pressed. The session answer is
// held back until the test lets it through: no waiting for time.

/** Holds back the answer about the session from now on. Call the result to let it through. */
async function holdSession(page: Page): Promise<() => Promise<void>> {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/api/auth/me', async (route) => {
    await held;
    // A request of a page that has since been left has nobody to answer.
    await route.continue().catch(() => {});
  });
  return async () => release();
}

/** A press as a hand makes it: the button stays down long enough for the page to change under it. */
const press = { delay: 100 };

test('the line of a field that is not ready never makes the next press miss', async ({ page }) => {
  // The whole issue fits, so nothing is scrolled: a browser can't make up for content that moves.
  await page.setViewportSize({ width: 1280, height: 800 });
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  const comment = page.getByRole('textbox', { name: 'Add a comment' });
  await expect(comment).toBeEditable();
  // Text long enough that it, and not the properties beside it, sets how tall the top of the page is: whatever comes
  // and goes above it then moves what is below.
  await page.getByText('Add a description…').click();
  const description = Array.from({ length: 5 }, (_, i) => `Step ${i + 1}.`).join('\n\n');
  await page.getByRole('textbox', { name: 'Description' }).fill(description);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('main').getByText('Step 5.')).toBeVisible();
  await expectSynced(page);

  const title = page.getByRole('textbox', { name: 'Title' });
  // The lines in the page, not their announcement to a screen reader.
  const notReady = page.getByRole('main').getByText(/Not ready yet\./);
  const notAdded = page.getByRole('main').getByText(/wasn’t added/);
  const modes = page.getByRole('radiogroup', { name: 'Editor mode' });

  // From the title, not ready, to a control further down.
  await holdSession(page);
  await page.reload();
  await title.click();
  await expect(notReady).toBeVisible();
  await modes.getByText('Preview').click(press);
  await expect(modes.getByRole('radio', { name: 'Preview' })).toBeChecked();
  await expect(notReady).toHaveCount(0);

  // A click on the description is answered too, and its line goes when the person goes on to another field.
  await holdSession(page);
  await page.reload();
  await page.getByText('Step 3.').click();
  await expect(notReady).toHaveCount(1);
  await title.click(press);
  await expect(title).toBeFocused();
  await expect(notReady).toHaveCount(1);
  await modes.getByText('Preview').click(press);
  await expect(modes.getByRole('radio', { name: 'Preview' })).toBeChecked();
  await expect(notReady).toHaveCount(0);

  // Typed too early on a phone, then ready: the next press still lands.
  await page.setViewportSize({ width: 390, height: 760 });
  const release = await holdSession(page);
  await page.reload();
  await title.click();
  await page.keyboard.press('a');
  await release();
  await expect(title).toBeEditable();
  await expect(notAdded).toBeVisible();
  await expect(title).toHaveValue('Fix the login page');
  await page.getByRole('button', { name: 'Priority: No priority' }).click(press);
  await expect(page.getByRole('dialog', { name: 'Change priority' })).toBeVisible();
});

test('text typed too early is asked for again, also by someone who has gone on', async ({ page }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  const comment = page.getByRole('textbox', { name: 'Add a comment' });
  await expect(comment).toBeEditable();

  const release = await holdSession(page);
  await page.reload();
  await comment.click();
  await page.keyboard.press('a');
  // Out of the field before the answer comes.
  await page.getByRole('heading', { name: 'Activity' }).click();
  await release();
  const notAdded = page.getByRole('main').getByText(/wasn’t added/);
  await expect(notAdded).toBeVisible();
  await comment.click();
  await page.keyboard.type('Hello');
  await expect(comment).toHaveValue('Hello');
  await expect(notAdded).toHaveCount(0);
});

test('the line of a field that is not ready lies on nothing, at any width', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  await createIssue(page, 'Fix the login page');
  await page.goto('/acme-rockets/issue/ACM-1');
  await page.getByRole('button', { name: 'Add a description…' }).click();
  // Long enough to set the height of the top of the page, so the gaps in it are the page's own.
  const steps = Array.from({ length: 6 }, (_, i) => `Step ${i + 1}.`).join('\n\n');
  await page.getByRole('textbox', { name: 'Description' }).fill(`${steps}\n\n\`\`\`\nnpm start\n\`\`\``);
  await page.keyboard.press('Escape');
  // Back from the editor, focus rests on "Edit description", which shows while it has it. A press anywhere on it is
  // its own, at a phone's width too, where the button below has a larger hit area; and a press below it lands (#682).
  const edit = page.getByRole('button', { name: 'Edit description' });
  await expect(edit).toBeFocused();
  const subIssues = page.getByRole('region', { name: 'Sub-issues' });
  for (const width of [390, 767, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await edit.scrollIntoViewIfNeeded();
    const pressed = await edit.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      // Clear of the rounded corners, which are not part of the button to a press.
      const points = [1, height / 2, height - 1].flatMap((down) =>
        [8, width / 2, width - 8].map((across) => document.elementFromPoint(x + across, y + down) === button),
      );
      return { height, elsewhere: points.filter((own) => !own).length, bottom: y + height };
    });
    expect(pressed.elsewhere, `presses on Edit description that go elsewhere at ${width}`).toBe(0);
    expect(pressed.height, `target height at ${width}`).toBeGreaterThanOrEqual(24);
    const below = await subIssues.boundingBox();
    expect(pressed.bottom, `under the description at ${width}`).toBeLessThanOrEqual(below?.y ?? 0);
  }
  await subIssues.getByRole('button', { name: 'Add sub-issue' }).click({ delay: 100 });
  await page.getByRole('textbox', { name: 'Sub-issue title' }).fill('Order more fuel');
  await page.keyboard.press('Enter');
  await expect(subIssues.getByRole('link', { name: /Order more fuel/ })).toBeVisible();
  await expectSynced(page);

  const main = page.getByRole('main');
  const title = page.getByRole('textbox', { name: 'Title' });
  const comment = page.getByRole('textbox', { name: 'Add a comment' });
  const notReady = main.getByText(/Not ready yet\./);
  const elsewhere = main.getByRole('heading', { name: 'Activity' });
  /** How far the line reaches into what comes after its field. */
  const overlap = async (next: Locator) => {
    const [line, block] = await Promise.all([notReady.boundingBox(), next.boundingBox()]);
    if (!line || !block) throw new Error('Nothing to measure');
    return Math.max(0, line.y + line.height - block.y);
  };
  /** How tall the page is inside whatever scrolls it. */
  const height = () =>
    comment.evaluate((field) => {
      let box = field.parentElement;
      while (box && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement;
      return box?.scrollHeight;
    });

  await holdSession(page);
  await page.reload();
  await expect(subIssues).toBeVisible();
  for (const width of [1280, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByText('Step 3.').click();
    await expect(notReady).toHaveCount(1);
    expect(await overlap(subIssues), `description at ${width}`).toBe(0);
    await elsewhere.click();
    await expect(notReady).toHaveCount(0);

    await title.click();
    // Below the title: the description beside the properties from 1024 px, the properties themselves under that.
    const next = page.getByRole('region', { name: width >= 1024 ? 'Description' : 'Properties' });
    expect(await overlap(next), `title at ${width}`).toBe(0);
    await elsewhere.click();

    const before = await height();
    await comment.click();
    await expect(notReady).toHaveCount(1);
    expect(await height(), `comment box at ${width}`).toBe(before);
    await elsewhere.click();
  }

  // A code block takes focus itself: the line still goes when the person goes on from it.
  await page.getByText('npm start').click();
  await expect(notReady).toHaveCount(1);
  await title.click();
  await expect(notReady).toHaveCount(1);
  await elsewhere.click();
  await expect(notReady).toHaveCount(0);
});

test('Create issue says it is not ready on a device that has no copy yet', async ({ page, browser }) => {
  await firstRun(page, newAddress('ada'), 'Acme Rockets');
  // Signed in, with nothing kept on the device.
  const { cookies } = await page.context().storageState();
  const device = await browser.newContext({ storageState: { cookies, origins: [] } });
  const other = await device.newPage();
  const release = await holdSession(other);
  await other.goto('/acme-rockets/my-issues');

  const sidebar = other.getByRole('navigation', { name: 'Sidebar' });
  await sidebar.getByRole('button', { name: /^Create issue/ }).click();
  // In the toast, and again for a screen reader.
  await expect(other.getByText('Not ready yet. Still checking your session.').first()).toBeVisible();
  await expect(other.getByRole('dialog')).toHaveCount(0);

  await release();
  await expectReadyForChanges(other);
  await pressUntilOpen(other, 'c', other.getByRole('dialog', { name: 'Create issue' }));
  await device.close();
});
