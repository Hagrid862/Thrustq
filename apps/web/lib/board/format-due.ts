const sameYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const otherYear = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * A due date as a card shows it: "Dec 12", and "Dec 12, 2027" in another year (glossary, "Numbers, names and
 * dates"). A due date is a calendar day, not a moment, so it is read as UTC and never moves with the time zone.
 */
export function dueLabel(date: string, now: Date = new Date()): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return date;
  return (day.getUTCFullYear() === now.getFullYear() ? sameYear : otherYear).format(day);
}
