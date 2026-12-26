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

/** Widths in px: a letter of a name (generous), the widest name, and the room between a diamond's centre and its name. */
const LETTER = 7.5;
const NAME_MAX = 160;
const NAME_GAP = 10;
/** The furthest a name may be moved from its diamond to get past the today line, and still read as its own. */
const NAME_GAP_MAX = 32;
const DIAMOND_HALF = 7;
/** The least room between two milestones of one line, and between a name and the today line. */
const BETWEEN = 8;
const BESIDE_TODAY = 4;

export type PlacedMilestone = {
  id: string;
  name: string;
  date: string;
  /** The line under the bar its diamond is on, from 0. */
  line: number;
  /** Where the name stands: beside its diamond, or centred on the line below. */
  side: 'left' | 'right' | 'below';
  /** Where the diamond's centre is, and where the name starts, in px from the start of the axis. */
  at: number;
  from: number;
  /** The most its name may take, in px: it is cut there. */
  width: number;
};

type Span = [from: number, to: number];
/** One way of placing a milestone: what it takes of its line and, where the name is below, of the next one. */
type Place = Pick<PlacedMilestone, 'side' | 'from' | 'width'> & { spans: Span[] };

/**
 * The places a milestone at `x` could take, best first. None lies on the today line at `now` or leaves the axis, but the
 * last resort: a name wider than the room there is.
 */
function places(x: number, now: number, lane: number, wanted: number): Place[] {
  const diamond: Span = [x - DIAMOND_HALF, x + DIAMOND_HALF];
  const fits = ({ from, width }: Place) => from >= 0 && from + width <= lane;
  const clear = ({ from, width }: Place) => now < from - BESIDE_TODAY || now > from + width + BESIDE_TODAY;
  const right = (gap: number): Place => ({
    side: 'right',
    from: x + gap,
    width: wanted,
    spans: [[diamond[0], x + gap + wanted]],
  });
  const left = (gap: number): Place => ({
    side: 'left',
    from: x - gap - wanted,
    width: wanted,
    spans: [[x - gap - wanted, diamond[1]]],
  });
  const usable = (each: Place) => fits(each) && clear(each);

  const beside = [right(NAME_GAP), left(NAME_GAP)].filter(usable);
  if (beside.length > 0) return beside;
  // A diamond near today: its name starts past the line, a little further off.
  const gap = Math.abs(now - x) + BESIDE_TODAY + 1;
  const past = gap <= NAME_GAP_MAX ? [now >= x ? right(gap) : left(gap)].filter(usable) : [];
  if (past.length > 0) return past;
  // No room on either side: the name goes under its diamond, moved in from the axis's ends and off the today line.
  const within = (from: number) => Math.min(Math.max(0, from), Math.max(0, lane - wanted));
  const under = [x - wanted / 2, x >= now ? now + BESIDE_TODAY + 1 : now - BESIDE_TODAY - 1 - wanted]
    .map(within)
    .map((from): Place => ({ side: 'below', from, width: wanted, spans: [diamond, [from, from + wanted]] }))
    .filter(usable);
  if (under.length > 0) return under;
  const width = Math.min(wanted, lane);
  const from = within(x - width / 2);
  return [{ side: 'below', from, width, spans: [diamond, [from, from + width]] }];
}

/**
 * Where each milestone goes: its diamond on a line under the bar, its name by it. A name never lies on another
 * milestone or on the today line: it stands right of its diamond, or left where the right has no room or today is in the
 * way, or under it where neither side will do, and takes a further line when its place is taken. `lane` is the width of
 * the axis in px. Widths are estimated from the letters, generously, and a name is cut at its estimate, so it can't
 * reach further than was reckoned.
 */
export function placeMilestones(
  milestones: readonly { id: string; name: string; target_date: string | null }[],
  range: TimelineRange,
  lane: number,
  today: number,
): { placed: PlacedMilestone[]; lines: number } {
  const at = (day: number) => (timelinePosition(day + 0.5, range) / 100) * lane;
  const lines: Span[][] = [];
  const free = (line: number, [from, to]: Span) =>
    (lines[line] ?? []).every(([start, end]) => to + BETWEEN <= start || from >= end + BETWEEN);
  const placed = milestones
    .flatMap(({ id, name, target_date: date }) => (date ? [{ id, name, date }] : []))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((milestone): PlacedMilestone => {
      const wanted = Math.min(NAME_MAX, Math.ceil(milestone.name.length * LETTER) + 4);
      const x = at(dayNumber(milestone.date));
      const options = places(x, at(today), lane, wanted);
      const fitsAt = (line: number) => (place: Place) => place.spans.every((span, next) => free(line + next, span));
      let line = 0;
      while (!options.some(fitsAt(line))) line += 1;
      const { side, from, width, spans } = options.find(fitsAt(line)) as Place;
      for (const [next, span] of spans.entries()) lines[line + next] = [...(lines[line + next] ?? []), span];
      return { ...milestone, line, side, at: x, from, width };
    });
  return { placed, lines: lines.length };
}
