/** An element's accessible description: `aria-description`, or the text of what `aria-describedby` points at. */
export function description(element: HTMLElement): string {
  const own = element.getAttribute('aria-description');
  if (own !== null) return own;
  const ids = element.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}
