import type { Page } from '@playwright/test';

declare global {
  interface Window {
    __mouseEvents?: string[];
  }
}

/**
 * For the keyboard-only run (success criterion 5): records every event a mouse makes in the page from now on. A key
 * press that activates a button also sends a `click`, but with no position (`detail` 0) and never a `mousedown`,
 * so only a real mouse (or a touch) shows here. The page must not be reloaded afterwards: the guard lives in it.
 */
export async function guardAgainstMouse(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__mouseEvents = [];
    const note = (event: Event) => window.__mouseEvents?.push(event.type);
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu', 'wheel']) {
      window.addEventListener(type, note, { capture: true });
    }
    window.addEventListener('click', (event) => (event as MouseEvent).detail > 0 && note(event), { capture: true });
  });
}

/** The mouse events recorded since `guardAgainstMouse`. Empty after a keyboard-only run. */
export async function mouseEvents(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__mouseEvents ?? []);
}
