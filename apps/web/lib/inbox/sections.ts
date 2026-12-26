/** The date groups of the Inbox, by the calendar day of the time a row shows, in the person's own time zone. */

export type InboxSection = 'Today' | 'Yesterday' | 'Last 7 days' | 'Last 30 days' | 'Older';

const startOfDay = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

export function inboxSection(iso: string, now: Date): InboxSection {
  // Rounded: a day with a clock change is 23 or 25 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Last 7 days';
  if (days < 30) return 'Last 30 days';
  return 'Older';
}
