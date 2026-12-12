const sameYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const otherYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });
const full = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The Date column of a list row: "Dec 6", and "Dec 2025" for another year (the 64 px column has no room for the
 * glossary's "Dec 6, 2025"; the full date is on hover, `fullDate`). Shown in the browser's time zone.
 */
export function listDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  return (date.getFullYear() === now.getFullYear() ? sameYear : otherYear).format(date);
}

/** The date and time for the hover (glossary, "Numbers, names and dates"). */
export function fullDate(iso: string): string {
  return full.format(new Date(iso));
}
