import { listDate } from '../list/format-date';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The time of a comment, as the design shows it ("25 min ago", "2 h ago", "Yesterday"): the last minute is "Just now",
 * then minutes, hours, "Yesterday" (the calendar day before, in the browser's time zone), days up to a week, then the
 * date ("Dec 6"). A time slightly in the future (clock skew with the server) reads as "Just now".
 */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const elapsed = now.getTime() - then.getTime();
  if (elapsed < MINUTE) return 'Just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  // Whole calendar days in the browser's time zone, so "Yesterday" is the day before, not 24 to 48 hours ago.
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(then)) / DAY);
  if (days <= 1) return 'Yesterday';
  if (days < 7) return `${days} d ago`;
  return listDate(iso, now);
}
