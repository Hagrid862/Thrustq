/** How a project's (or an initiative's) dates and progress read (#696, #709). No mutation: any component reads it. */

/** `YYYY-MM-DD` as "Dec 12, 2026", read as that calendar day wherever the browser is; `null` for no date. */
export function dayLabel(value: string | null): string | null {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(
    new Date(year, month - 1, day),
  );
}

/** "3 of 5 done (60%)"; "No issues" for nothing to count. */
export function progressSentence({ done, total }: { done: number; total: number }): string {
  if (total === 0) return 'No issues';
  return `${done} of ${total} done (${Math.round((done / total) * 100)}%)`;
}

/** How far a target date is from today: "Today", "In 40 days", "6 days ago". */
export function daysUntil(date: string, today: string): string {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days === 0) return 'Today';
  const count = Math.abs(days) === 1 ? '1 day' : `${Math.abs(days)} days`;
  return days > 0 ? `In ${count}` : `${count} ago`;
}

/** The target date as a figure of `ProgressTile`. How far it is says nothing once the work is over. */
export function targetFact(date: string | null, today: string, over: boolean) {
  const value = dayLabel(date);
  if (!date || !value) return { label: 'Target date', value: 'None' };
  return { label: 'Target date', value, note: over ? undefined : daysUntil(date, today) };
}
