/** Whether a radio or checkbox is chosen: a native input, or a segment (`segmented-control`), which is a button. */
export function isChecked(element: HTMLElement): boolean {
  return element instanceof HTMLInputElement ? element.checked : element.getAttribute('aria-checked') === 'true';
}
