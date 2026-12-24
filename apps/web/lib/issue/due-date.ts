/**
 * Choosing a due date without a calendar (#702): the ready-made dates of the pickers and the dates a person can type
 * ("fri", "dec 31", "in 2 weeks"). A due date is a calendar day (`YYYY-MM-DD`); "today" is the person's own day.
 * Pure, so the pickers, the command menu and the create form offer the same rows.
 */
import { dateSchema, type IssueStatus } from '@thrustq/shared';

const pad = (value: number) => String(value).padStart(2, '0');

/** The day `now` is in the person's time zone. */
export function localDay(now: number): string {
  const date = new Date(now);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The arithmetic is in UTC, where every day has 24 hours.
const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);

function addDays(day: string, days: number): string {
  const date = parse(day);
  date.setUTCDate(date.getUTCDate() + days);
  return format(date);
}

/** The same day of a later month, or the last day of a month that is shorter. */
function addMonths(day: string, months: number): string {
  const from = parse(day);
  const date = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(from.getUTCDate(), last));
  return format(date);
}

/** The next `weekday` (0 is Sunday) strictly after `day`. */
function nextWeekday(day: string, weekday: number): string {
  const ahead = (weekday - parse(day).getUTCDay() + 7) % 7;
  return addDays(day, ahead === 0 ? 7 : ahead);
}

export type DueDatePreset = { label: string; date: string };

/** The ready-made dates, without two names for one day. */
export function dueDatePresets(today: string): DueDatePreset[] {
  const weekday = parse(today).getUTCDay();
  const presets: DueDatePreset[] = [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    // Friday: on a Friday that is today, which "Today" has already.
    { label: 'End of this week', date: weekday === 5 ? today : nextWeekday(today, 5) },
    { label: 'In one week', date: addDays(today, 7) },
    { label: 'In one month', date: addMonths(today, 1) },
  ];
  return presets.filter((preset, index) => presets.findIndex((other) => other.date === preset.date) === index);
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** The index of the name a word is the start of, three letters or more. */
const named = (names: readonly string[], word: string) =>
  word.length < 3 ? -1 : names.findIndex((name) => name.startsWith(word));

/** `YYYY-MM-DD` when the day exists, else `null`: there is no 31 February. */
function calendarDay(year: number, month: number, date: number): string | null {
  const day = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(date)}`;
  return year >= 1000 && year <= 9999 && dateSchema.safeParse(day).success ? day : null;
}

/** A month and a day without a year: the first one from `today` on. */
function monthDay(today: string, month: number, date: number, year?: number): string | null {
  if (year !== undefined) return calendarDay(year, month, date);
  const from = parse(today).getUTCFullYear();
  // Up to four years on for 29 February.
  for (let next = from; next <= from + 4; next += 1) {
    const day = calendarDay(next, month, date);
    if (day !== null && day >= today) return day;
  }
  return null;
}

/**
 * The day a typed text names, or `null`: `2026-12-31`, `today`, `tomorrow`, a weekday (`fri`, `next friday`), a month
 * and a day (`dec 31`, `31 december 2027`), `in 3 days`, `2 weeks`, `1 month`.
 */
export function parseDueDate(text: string, today: string): string | null {
  const query = text.trim().toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (query === 'today') return today;
  if (query === 'tomorrow') return addDays(today, 1);

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
  if (iso) return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const later = /^(?:in )?(\d{1,3}) ?(d|days?|w|weeks?|m|months?)$/.exec(query);
  if (later) {
    const amount = Number(later[1]);
    const unit = later[2]?.[0];
    if (unit === 'm') return addMonths(today, amount);
    return addDays(today, unit === 'w' ? amount * 7 : amount);
  }

  const weekday = named(WEEKDAYS, query.replace(/^next /, ''));
  if (weekday >= 0) return nextWeekday(today, weekday);

  const words = /^(?:([a-z]+) (\d{1,2})|(\d{1,2}) ([a-z]+))(?: (\d{4}))?$/.exec(query);
  if (words) {
    const month = named(MONTHS, words[1] ?? words[4] ?? '');
    if (month < 0) return null;
    return monthDay(today, month + 1, Number(words[2] ?? words[3]), words[5] ? Number(words[5]) : undefined);
  }
  return null;
}

/** Whether the date has passed and the work is still open. */
export function isOverdue(dueDate: string | null, status: IssueStatus, today: string): boolean {
  return dueDate !== null && dueDate < today && status !== 'done' && status !== 'canceled';
}

/** What a screen reader hears once the person's own change is accepted; `label` is the date as written. */
export const dueDateChangeText = (label: string | null) => (label ? `Due date set to ${label}` : 'Due date removed');
