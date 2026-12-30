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
