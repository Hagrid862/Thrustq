// What a test reads in the command menu, which is Lurt's `CommandPalette`.

/**
 * A row's text as it is seen: without the `↵` the palette keeps at the end of every row (shown on the highlighted one)
 * and without what is there for screen readers only.
 */
export function rowText(row: Element | null | undefined): string {
  if (!row) return '';
  const shown = row.cloneNode(true) as Element;
  for (const extra of shown.querySelectorAll('[data-enter-key], .sr-only')) extra.remove();
  return shown.textContent ?? '';
}

/** What the open menu tells a screen reader: how many results there are, or why there are none. */
export const menuStatus = () => document.querySelector('[data-command-menu] [role="status"]')?.textContent ?? '';

/** The rows of the open menu without their keys: the reference, the title and the second line. */
export const commandTitles = () =>
  [...document.querySelectorAll('[data-command-menu] [role="option"]')].map((row) => {
    const shown = row.cloneNode(true) as Element;
    shown.querySelector('[data-shortcut]')?.remove();
    return rowText(shown);
  });

/** The keys a row shows, as a screen reader hears them; `null` for a row without a shortcut. */
export function rowShortcut(row: Element): string | null {
  const slot = row.querySelector('[data-shortcut]');
  return slot ? ((slot.querySelector('.sr-only') ?? slot).textContent ?? '') : null;
}
