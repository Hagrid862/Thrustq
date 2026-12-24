/** The times a snooze or a reminder is offered for (#704), in the person's own time zone. */

export type TimeChoice = { id: string; label: string; at: Date };

/** The hour a day-sized choice lands on. */
const MORNING = 9;

function morning(from: Date, days: number): Date {
  const at = new Date(from);
  at.setDate(at.getDate() + days);
  at.setHours(MORNING, 0, 0, 0);
  return at;
}

function inAMonth(from: Date): Date {
  const at = new Date(from.getFullYear(), from.getMonth() + 1, 1, MORNING);
  // The same day of the next month, or its last one: 31 January gives 28 February.
  const last = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  at.setDate(Math.min(from.getDate(), last));
  return at;
}

export function timeChoices(now: Date = new Date()): TimeChoice[] {
  return [
    { id: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 3_600_000) },
    { id: 'tomorrow', label: 'Tomorrow', at: morning(now, 1) },
    // The next Monday, a week ahead on a Monday.
    { id: 'week', label: 'Next week', at: morning(now, (8 - now.getDay()) % 7 || 7) },
    { id: 'month', label: 'In 1 month', at: inAMonth(now) },
  ];
}

const clock = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const dayWithYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "Today, 14:00", "Tomorrow, 09:00", "Dec 30, 09:00". */
export function timeLabel(at: Date, now: Date = new Date()): string {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const date =
    at.toDateString() === now.toDateString()
      ? 'Today'
      : at.toDateString() === tomorrow.toDateString()
        ? 'Tomorrow'
        : (at.getFullYear() === now.getFullYear() ? day : dayWithYear).format(at);
  return `${date}, ${clock.format(at)}`;
}

/** The value of an `<input type="datetime-local">` for a moment, and back. */
export function toLocalInput(at: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}
