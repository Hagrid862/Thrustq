/** What the page says about a key press: is the person typing, is an overlay open, does the target need the key. */

const nonTextInputs = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** A field the person types in: inputs, textareas, the editor (`contenteditable`) and filter comboboxes. */
export function isTextEntry(element: Element): boolean {
  if (element instanceof HTMLInputElement) return !nonTextInputs.has(element.type);
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  const editable =
    '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]';
  return element.closest(editable) !== null;
}

const pressable =
  'button, a[href], summary, input, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"], [role="tab"], [role="option"]';
const steerable = 'input[type="radio"], input[type="range"], [role="radio"], [role="slider"], [role="tab"]';

/**
 * `Enter` and `Space` belong to the focused button or link, arrows to a focused radio or slider, `Space` and arrows to a
 * focused region that scrolls with them (`data-scroll-keys`). The selected row or card (`data-selection-item`) is the
 * exception: page keys act on it.
 */
export function targetNeedsKey(event: KeyboardEvent, element: Element): boolean {
  if (event.ctrlKey || event.metaKey || element.hasAttribute('data-selection-item')) return false;
  if ((event.key === ' ' || event.key.startsWith('Arrow')) && element.closest('[data-scroll-keys]')) return true;
  if (event.key === 'Enter' || event.key === ' ') return element.matches(pressable);
  if (event.key.startsWith('Arrow')) return element.matches(steerable);
  return false;
}

/** Not on its way out: Base UI keeps a closing popup in the page while it animates. */
function isShown(element: Element) {
  return !element.closest('[hidden], [inert], [data-closed], [data-ending-style]');
}

/** The topmost open menu, popover, picker or dialog, if any. */
export function openOverlay(): Element | null {
  const overlays = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]');
  return Array.from(overlays).findLast(isShown) ?? null;
}

export function isTooltipOpen(): boolean {
  return Array.from(document.querySelectorAll('[role="tooltip"]')).some(isShown);
}
