/** The time axis of the timeline (#709), without React: calendar days as numbers, and where each one sits. */

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` as a count of days, the same wherever the browser is. */
export function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1) / DAY_MS;
}

/** The days shown: `start` up to, not including, `end`. */
export type TimelineRange = { start: number; end: number };

function monthOf(day: number): { year: number; month: number } {
  const date = new Date(day * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

const monthStart = (year: number, month: number) => Date.UTC(year, month, 1) / DAY_MS;

/** Whole months holding every date and today, and at least three of them. */
export function timelineRange(dates: readonly string[], today: string): TimelineRange {
  let min = dayNumber(today);
  let max = min;
  for (const date of dates) {
    const day = dayNumber(date);
    if (day < min) min = day;
    if (day > max) max = day;
  }
  const first = monthOf(min);
  const last = monthOf(max);
  const start = monthStart(first.year, first.month);
  const end = monthStart(last.year, last.month + 1);
  const atLeast = monthStart(first.year, first.month + 3);
  return { start, end: Math.max(end, atLeast) };
}

/** Where the start of a day sits, in percent of the range. */
export function timelinePosition(day: number, range: TimelineRange): number {
  return ((day - range.start) / (range.end - range.start)) * 100;
}

export type TimelineTick = { day: number; label: string };

const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * The marks of the axis: a month each, quarters past a year and a half, years past four. A range of centuries (a date
 * typed wrong) gets wider steps, so the marks stay few.
 */
export function timelineTicks(range: TimelineRange): TimelineTick[] {
  const first = monthOf(range.start);
  const last = monthOf(range.end);
  const months = (last.year - first.year) * 12 + last.month - first.month;
  let step = 1;
  if (months > 18) step = 3;
  if (months > 48) step = 12 * Math.ceil(months / (12 * 24));
  const ticks: TimelineTick[] = [];
  const following = (month: number) => (Math.floor(month / step) + 1) * step;
  // The first mark is where the range starts, unless the next one is too close for both labels; the ones after it are
  // on the step's own months (January, April, …).
  const begin = following(first.month) - first.month < step * 0.75 ? following(first.month) : first.month;
  for (let month = begin; month < first.month + months; month = following(month)) {
    const day = monthStart(first.year, month);
    ticks.push({ day, label: monthLabel.format(new Date(day * DAY_MS)) });
  }
  return ticks;
}
