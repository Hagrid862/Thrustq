import { describe, expect, it } from 'vitest';
import {
  compileIssueFilter,
  type FilterableIssue,
  type IssueFilter,
  type IssueFilterCondition,
  type IssueFilterContext,
  issueFilterClock,
  issueFilterKey,
  issueFilterSchema,
  isTimeZone,
  localDate,
  normalizeIssueFilter,
  timeZoneSchema,
} from './issue-filter.js';

// The fields #433 added: due date, created, updated, creator and cycle. Each predicate is tested alone, with the clock
// pinned, including the instants where a person's date and UTC's differ.

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const ANA = id(1);
const BEN = id(2);
const C_NOW = id(30);
const C_NEXT = id(31);
const C_OLD = id(32);
const C_UNKNOWN = id(33);

const issue = (over: Partial<FilterableIssue> = {}): FilterableIssue => ({
  status: 'todo',
  priority: 'high',
  assignee_id: null,
  project_id: id(10),
  creator_id: ANA,
  due_date: null,
  cycle_id: null,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
  ...over,
});
const filter = (match: 'all' | 'any', ...conditions: IssueFilterCondition[]): IssueFilter => ({
  version: 2,
  match,
  conditions,
});
const noLabels = () => [] as string[];

// Wednesday 16 December 2026, 10:30 in UTC.
const NOW = new Date('2026-12-16T10:30:00.000Z');

const CYCLES: Record<string, { starts_on: string; ends_on: string }> = {
  [C_OLD]: { starts_on: '2026-11-16', ends_on: '2026-11-29' },
  [C_NOW]: { starts_on: '2026-12-14', ends_on: '2026-12-27' },
  [C_NEXT]: { starts_on: '2026-12-28', ends_on: '2027-01-10' },
};

function context(now: Date = NOW, timeZone = 'UTC'): IssueFilterContext {
  return { clock: issueFilterClock(now, timeZone), cycleOf: (cycleId) => CYCLES[cycleId] };
}

function passes(condition: IssueFilterCondition, row: FilterableIssue, ctx: IssueFilterContext = context()) {
  return compileIssueFilter(filter('all', condition), ctx)(row, noLabels);
}

describe('the clock', () => {
  it('reads the date of a time zone, not the UTC one', () => {
    // 23:30 on 16 December in UTC is already the 17th in Warsaw and Auckland, still the 16th in Los Angeles.
    const late = new Date('2026-12-16T23:30:00.000Z');
    expect(localDate(late, 'UTC')).toBe('2026-12-16');
    expect(localDate(late, 'Europe/Warsaw')).toBe('2026-12-17');
    expect(localDate(late, 'Pacific/Auckland')).toBe('2026-12-17');
    expect(localDate(late, 'America/Los_Angeles')).toBe('2026-12-16');
    // The extremes: UTC+14 is a day ahead from 10:00 UTC on, UTC-12 a day behind until 12:00 UTC.
    expect(localDate(new Date('2026-12-16T10:00:00.000Z'), 'Pacific/Kiritimati')).toBe('2026-12-17');
    expect(localDate(new Date('2026-12-16T11:59:00.000Z'), 'Etc/GMT+12')).toBe('2026-12-15');
    expect(localDate(new Date('2026-12-16T12:00:00.000Z'), 'Etc/GMT+12')).toBe('2026-12-16');
  });

  it('follows daylight saving time: the offset of the day, not of the zone', () => {
    // Warsaw is UTC+1 in winter and UTC+2 in summer: 22:30 UTC is after midnight only in summer.
    expect(localDate(new Date('2026-12-16T22:30:00.000Z'), 'Europe/Warsaw')).toBe('2026-12-16');
    expect(localDate(new Date('2026-06-16T22:30:00.000Z'), 'Europe/Warsaw')).toBe('2026-06-17');
  });

  it('puts the week from Monday to Sunday around today, across a month and a year', () => {
    expect(issueFilterClock(NOW).weekStart).toBe('2026-12-14');
    expect(issueFilterClock(NOW).weekEnd).toBe('2026-12-20');
    // A Sunday belongs to the week that ends on it, a Monday starts the next.
    expect(issueFilterClock(new Date('2026-12-20T12:00:00.000Z'))).toMatchObject({
      weekStart: '2026-12-14',
      weekEnd: '2026-12-20',
    });
    expect(issueFilterClock(new Date('2026-12-21T12:00:00.000Z'))).toMatchObject({
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
    });
    expect(issueFilterClock(new Date('2027-01-01T12:00:00.000Z'))).toMatchObject({
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
    });
  });

  it('counts the windows back from now', () => {
    const { since } = issueFilterClock(NOW);
    expect(since.last_24h).toBe('2026-12-15T10:30:00.000Z');
    expect(since.last_7d).toBe('2026-12-09T10:30:00.000Z');
    expect(since.last_30d).toBe('2026-11-16T10:30:00.000Z');
  });

  it('knows an IANA name and refuses anything else', () => {
    expect(isTimeZone('Europe/Warsaw')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
    expect(timeZoneSchema.safeParse('Europe/Warsaw').success).toBe(true);
    expect(timeZoneSchema.safeParse('Not/AZone').success).toBe(false);
  });
});

describe('due date', () => {
  const due = (values: ('overdue' | 'due_this_week')[], op: 'is_any_of' | 'is_none_of' = 'is_any_of') =>
    ({ field: 'due_date', op, values }) as IssueFilterCondition;

  it('overdue is before today, and today itself is not', () => {
    const overdue = due(['overdue']);
    expect(passes(overdue, issue({ due_date: '2026-12-15' }))).toBe(true);
    expect(passes(overdue, issue({ due_date: '2026-12-16' }))).toBe(false);
    expect(passes(overdue, issue({ due_date: '2026-12-17' }))).toBe(false);
    expect(passes(overdue, issue({ due_date: null }))).toBe(false);
  });

  it('due this week is Monday to Sunday of the week today is in', () => {
    const week = due(['due_this_week']);
    expect(passes(week, issue({ due_date: '2026-12-13' }))).toBe(false);
    expect(passes(week, issue({ due_date: '2026-12-14' }))).toBe(true);
    expect(passes(week, issue({ due_date: '2026-12-16' }))).toBe(true);
    expect(passes(week, issue({ due_date: '2026-12-20' }))).toBe(true);
    expect(passes(week, issue({ due_date: '2026-12-21' }))).toBe(false);
    expect(passes(week, issue({ due_date: null }))).toBe(false);
  });

  it('several values are any of them', () => {
    const either = due(['overdue', 'due_this_week']);
    expect(passes(either, issue({ due_date: '2026-11-01' }))).toBe(true);
    expect(passes(either, issue({ due_date: '2026-12-18' }))).toBe(true);
    expect(passes(either, issue({ due_date: '2027-02-01' }))).toBe(false);
  });

  it('"is none of" keeps the issues with no due date, "is empty" is only those', () => {
    expect(passes(due(['overdue'], 'is_none_of'), issue({ due_date: null }))).toBe(true);
    expect(passes(due(['overdue'], 'is_none_of'), issue({ due_date: '2026-12-01' }))).toBe(false);
    expect(passes(due(['overdue'], 'is_none_of'), issue({ due_date: '2026-12-30' }))).toBe(true);
    expect(passes({ field: 'due_date', op: 'is_empty' }, issue({ due_date: null }))).toBe(true);
    expect(passes({ field: 'due_date', op: 'is_empty' }, issue({ due_date: '2026-12-30' }))).toBe(false);
    expect(passes({ field: 'due_date', op: 'is_not_empty' }, issue({ due_date: '2026-12-30' }))).toBe(true);
  });

  it('the same date is overdue in one time zone and not in another (time zone edges)', () => {
    // 23:30 UTC on Wednesday 16 December: Thursday the 17th in Auckland (UTC+13) and Warsaw, still the 16th in Los Angeles.
    const late = new Date('2026-12-16T23:30:00.000Z');
    const row = issue({ due_date: '2026-12-16' });
    const overdue = due(['overdue']);
    expect(passes(overdue, row, context(late, 'UTC'))).toBe(false);
    expect(passes(overdue, row, context(late, 'Europe/Warsaw'))).toBe(true);
    expect(passes(overdue, row, context(late, 'Pacific/Auckland'))).toBe(true);
    expect(passes(overdue, row, context(late, 'America/Los_Angeles'))).toBe(false);
    // At the other edge: 01:00 UTC on Monday 21 December is still Sunday 20 in Los Angeles, so the week has not turned.
    const monday = new Date('2026-12-21T01:00:00.000Z');
    const sunday = issue({ due_date: '2026-12-20' });
    expect(passes(due(['due_this_week']), sunday, context(monday, 'UTC'))).toBe(false);
    expect(passes(due(['due_this_week']), sunday, context(monday, 'America/Los_Angeles'))).toBe(true);
    expect(passes(due(['overdue']), sunday, context(monday, 'UTC'))).toBe(true);
    expect(passes(due(['overdue']), sunday, context(monday, 'America/Los_Angeles'))).toBe(false);
  });
});

describe('created and updated', () => {
  const age = (field: 'created' | 'updated', values: ('last_24h' | 'last_7d' | 'last_30d')[], op = 'is_any_of') =>
    ({ field, op, values }) as IssueFilterCondition;

  it('keeps what is newer than the window, and counts the second it starts at', () => {
    const day = age('created', ['last_24h']);
    expect(passes(day, issue({ created_at: '2026-12-16T10:00:00.000Z' }))).toBe(true);
    expect(passes(day, issue({ created_at: '2026-12-15T10:30:00.000Z' }))).toBe(true);
    expect(passes(day, issue({ created_at: '2026-12-15T10:29:59.999Z' }))).toBe(false);
  });

  it('reads the field it names', () => {
    const row = issue({ created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-12-16T09:00:00.000Z' });
    expect(passes(age('created', ['last_30d']), row)).toBe(false);
    expect(passes(age('updated', ['last_30d']), row)).toBe(true);
    expect(passes(age('updated', ['last_24h']), row)).toBe(true);
  });

  it('7 and 30 days are rolling windows, not calendar days', () => {
    expect(passes(age('created', ['last_7d']), issue({ created_at: '2026-12-09T10:30:00.000Z' }))).toBe(true);
    expect(passes(age('created', ['last_7d']), issue({ created_at: '2026-12-09T10:29:00.000Z' }))).toBe(false);
    expect(passes(age('created', ['last_30d']), issue({ created_at: '2026-11-16T10:30:00.000Z' }))).toBe(true);
    expect(passes(age('created', ['last_30d']), issue({ created_at: '2026-11-16T10:29:00.000Z' }))).toBe(false);
  });

  it('a time zone does not move the windows (they are instants)', () => {
    const row = issue({ created_at: '2026-12-15T11:00:00.000Z' });
    for (const zone of ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12']) {
      expect(passes(age('created', ['last_24h']), row, context(NOW, zone))).toBe(true);
    }
  });

  it('several windows are the widest, "is none of" is older than the window, a time is never empty', () => {
    expect(passes(age('created', ['last_24h', 'last_7d']), issue({ created_at: '2026-12-12T00:00:00.000Z' }))).toBe(
      true,
    );
    expect(passes(age('created', ['last_7d'], 'is_none_of'), issue({ created_at: '2026-12-01T00:00:00.000Z' }))).toBe(
      true,
    );
    expect(passes(age('created', ['last_7d'], 'is_none_of'), issue({ created_at: '2026-12-15T00:00:00.000Z' }))).toBe(
      false,
    );
    expect(passes({ field: 'created', op: 'is_empty' }, issue())).toBe(false);
    expect(passes({ field: 'updated', op: 'is_not_empty' }, issue())).toBe(true);
  });
});

describe('creator', () => {
  it('is the person who made the issue', () => {
    const anyOf = (...values: string[]) => ({ field: 'creator', op: 'is_any_of', values }) as IssueFilterCondition;
    expect(passes(anyOf(ANA), issue({ creator_id: ANA }))).toBe(true);
    expect(passes(anyOf(ANA), issue({ creator_id: BEN }))).toBe(false);
    expect(passes(anyOf(ANA, BEN), issue({ creator_id: BEN }))).toBe(true);
    expect(passes({ field: 'creator', op: 'is_none_of', values: [ANA] }, issue({ creator_id: BEN }))).toBe(true);
    expect(passes({ field: 'creator', op: 'is_none_of', values: [ANA] }, issue({ creator_id: ANA }))).toBe(false);
  });

  it('is always set, so "is empty" matches nothing', () => {
    expect(passes({ field: 'creator', op: 'is_empty' }, issue())).toBe(false);
    expect(passes({ field: 'creator', op: 'is_not_empty' }, issue())).toBe(true);
  });
});

describe('cycle', () => {
  const cycle = (values: string[], op: 'is_any_of' | 'is_none_of' = 'is_any_of') =>
    ({ field: 'cycle', op, values }) as IssueFilterCondition;

  it('current is a cycle that today (UTC) is in, the first and the last day included', () => {
    for (const day of ['2026-12-14T00:00:00.000Z', '2026-12-20T12:00:00.000Z', '2026-12-27T23:59:59.000Z']) {
      expect(passes(cycle(['current']), issue({ cycle_id: C_NOW }), context(new Date(day)))).toBe(true);
    }
    expect(passes(cycle(['current']), issue({ cycle_id: C_NOW }), context(new Date('2026-12-28T00:00:00.000Z')))).toBe(
      false,
    );
    expect(passes(cycle(['current']), issue({ cycle_id: C_NOW }), context(new Date('2026-12-13T23:59:59.000Z')))).toBe(
      false,
    );
    expect(passes(cycle(['current']), issue({ cycle_id: C_NEXT }))).toBe(false);
    expect(passes(cycle(['current']), issue({ cycle_id: C_OLD }))).toBe(false);
  });

  it("cycles run on UTC days whatever the person's time zone is (P1)", () => {
    // 23:30 UTC on the 27th, the last day of the cycle: already the 28th in Warsaw, but the cycle has not ended.
    const lastEvening = new Date('2026-12-27T23:30:00.000Z');
    expect(passes(cycle(['current']), issue({ cycle_id: C_NOW }), context(lastEvening, 'Europe/Warsaw'))).toBe(true);
    // And the next one has not started, though the person's calendar already says the 28th.
    expect(passes(cycle(['upcoming']), issue({ cycle_id: C_NEXT }), context(lastEvening, 'Europe/Warsaw'))).toBe(true);
    expect(passes(cycle(['current']), issue({ cycle_id: C_NEXT }), context(lastEvening, 'Europe/Warsaw'))).toBe(false);
  });

  it('upcoming is a cycle that has not started', () => {
    expect(passes(cycle(['upcoming']), issue({ cycle_id: C_NEXT }))).toBe(true);
    expect(passes(cycle(['upcoming']), issue({ cycle_id: C_NOW }))).toBe(false);
    expect(passes(cycle(['upcoming']), issue({ cycle_id: C_OLD }))).toBe(false);
    expect(passes(cycle(['upcoming']), issue({ cycle_id: null }))).toBe(false);
  });

  it('a cycle by its ID, alone or with the keywords', () => {
    expect(passes(cycle([C_OLD]), issue({ cycle_id: C_OLD }))).toBe(true);
    expect(passes(cycle([C_OLD]), issue({ cycle_id: C_NOW }))).toBe(false);
    expect(passes(cycle(['current', C_OLD]), issue({ cycle_id: C_OLD }))).toBe(true);
    expect(passes(cycle(['current', C_OLD]), issue({ cycle_id: C_NOW }))).toBe(true);
    expect(passes(cycle(['current', C_OLD]), issue({ cycle_id: C_NEXT }))).toBe(false);
    expect(passes(cycle(['current', 'upcoming']), issue({ cycle_id: C_NEXT }))).toBe(true);
  });

  it('a cycle the copy has no dates for is matched by its ID only', () => {
    expect(passes(cycle(['current', 'upcoming']), issue({ cycle_id: C_UNKNOWN }))).toBe(false);
    expect(passes(cycle([C_UNKNOWN]), issue({ cycle_id: C_UNKNOWN }))).toBe(true);
  });

  it('"is none of" keeps the issues in no cycle, "is empty" is only those', () => {
    expect(passes(cycle(['current'], 'is_none_of'), issue({ cycle_id: null }))).toBe(true);
    expect(passes(cycle(['current'], 'is_none_of'), issue({ cycle_id: C_NOW }))).toBe(false);
    expect(passes(cycle(['current'], 'is_none_of'), issue({ cycle_id: C_OLD }))).toBe(true);
    expect(passes({ field: 'cycle', op: 'is_empty' }, issue({ cycle_id: null }))).toBe(true);
    expect(passes({ field: 'cycle', op: 'is_empty' }, issue({ cycle_id: C_OLD }))).toBe(false);
    expect(passes({ field: 'cycle', op: 'is_not_empty' }, issue({ cycle_id: C_OLD }))).toBe(true);
  });

  it('without a context, a keyword matches nothing and an ID still matches', () => {
    const keyword = compileIssueFilter(filter('all', cycle(['current', 'upcoming'])));
    expect(keyword(issue({ cycle_id: C_NOW }), noLabels)).toBe(false);
    const byId = compileIssueFilter(filter('all', cycle([C_NOW])));
    expect(byId(issue({ cycle_id: C_NOW }), noLabels)).toBe(true);
  });
});

describe('the new fields in a filter', () => {
  it('mix with the old ones under all and any', () => {
    const conditions: IssueFilterCondition[] = [
      { field: 'status', op: 'is_none_of', values: ['done', 'canceled'] },
      { field: 'due_date', op: 'is_any_of', values: ['overdue'] },
    ];
    const overdueTodo = issue({ due_date: '2026-12-10' });
    const overdueDone = issue({ due_date: '2026-12-10', status: 'done' });
    const later = issue({ due_date: '2027-01-10' });
    const all = compileIssueFilter(filter('all', ...conditions), context());
    expect([overdueTodo, overdueDone, later].map((row) => all(row, noLabels))).toEqual([true, false, false]);
    const any = compileIssueFilter(filter('any', ...conditions), context());
    expect([overdueTodo, overdueDone, later].map((row) => any(row, noLabels))).toEqual([true, true, true]);
  });

  it('parse, and refuse a value the field does not take', () => {
    const parse = (condition: unknown) =>
      issueFilterSchema.safeParse({ version: 2, match: 'all', conditions: [condition] }).success;
    expect(parse({ field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] })).toBe(true);
    expect(parse({ field: 'due_date', op: 'is_empty' })).toBe(true);
    expect(parse({ field: 'due_date', op: 'is_any_of', values: ['last_7d'] })).toBe(false);
    expect(parse({ field: 'created', op: 'is_any_of', values: ['last_24h', 'last_30d'] })).toBe(true);
    expect(parse({ field: 'updated', op: 'is_none_of', values: ['yesterday'] })).toBe(false);
    expect(parse({ field: 'creator', op: 'is_any_of', values: [ANA] })).toBe(true);
    expect(parse({ field: 'creator', op: 'is_any_of', values: [null] })).toBe(false);
    expect(parse({ field: 'creator', op: 'is_any_of', values: ['me'] })).toBe(false);
    expect(parse({ field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming', C_OLD] })).toBe(true);
    expect(parse({ field: 'cycle', op: 'is_any_of', values: ['none'] })).toBe(false);
    expect(parse({ field: 'cycle', op: 'is_any_of', values: [] })).toBe(false);
    expect(parse({ field: 'cycle', op: 'is_empty', values: ['current'] })).toBe(false);
  });

  it('normalize puts the values in the order of the field, with a cycle ID after the keywords', () => {
    const normal = normalizeIssueFilter(
      filter(
        'all',
        { field: 'cycle', op: 'is_any_of', values: [C_OLD, 'upcoming', 'current'] },
        { field: 'created', op: 'is_any_of', values: ['last_30d', 'last_24h'] },
        { field: 'due_date', op: 'is_any_of', values: ['due_this_week', 'overdue'] },
      ),
    );
    expect(normal.conditions.map((condition) => ('values' in condition ? condition.values : null))).toEqual([
      ['current', 'upcoming', C_OLD],
      ['last_24h', 'last_30d'],
      ['overdue', 'due_this_week'],
    ]);
    expect(
      issueFilterKey(filter('all', { field: 'due_date', op: 'is_any_of', values: ['due_this_week', 'overdue'] })),
    ).toBe(issueFilterKey(filter('all', { field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] })));
  });
});

describe('the SLA', () => {
  // NOW is 10:30 on 16 December. A state is the one `slaStateOf` gives (#810).
  const sla = (started: string | null, breaches: string | null, completed: string | null = null) =>
    issue({ sla_started_at: started, sla_breaches_at: breaches, sla_completed_at: completed });
  const rows = {
    on_track: sla('2026-12-16T09:00:00.000Z', '2026-12-20T09:00:00.000Z'),
    at_risk: sla('2026-12-10T09:00:00.000Z', '2026-12-16T12:00:00.000Z'),
    breached: sla('2026-12-10T09:00:00.000Z', '2026-12-16T10:30:00.000Z'),
    met: sla('2026-12-10T09:00:00.000Z', '2026-12-12T09:00:00.000Z', '2026-12-11T09:00:00.000Z'),
    missed: sla('2026-12-10T09:00:00.000Z', '2026-12-12T09:00:00.000Z', '2026-12-13T09:00:00.000Z'),
    none: sla(null, null),
  };
  const kept = (condition: IssueFilterCondition) =>
    Object.entries(rows)
      .filter(([, row]) => passes(condition, row))
      .map(([name]) => name);

  it('keeps the issues in a state, and "No SLA" as the empty one', () => {
    for (const state of ['on_track', 'at_risk', 'breached', 'met', 'missed'] as const) {
      expect(kept({ field: 'sla', op: 'is_any_of', values: [state] })).toEqual([state]);
    }
    expect(kept({ field: 'sla', op: 'is_none_of', values: ['breached', 'missed'] })).toEqual([
      'on_track',
      'at_risk',
      'met',
      'none',
    ]);
    expect(kept({ field: 'sla', op: 'is_empty' })).toEqual(['none']);
    expect(kept({ field: 'sla', op: 'is_not_empty' })).toEqual(['on_track', 'at_risk', 'breached', 'met', 'missed']);
  });

  it('needs version 3, which is what a filter with it is written as', () => {
    const conditions: IssueFilterCondition[] = [{ field: 'sla', op: 'is_any_of', values: ['breached'] }];
    expect(issueFilterSchema.safeParse({ version: 2, match: 'all', conditions }).success).toBe(false);
    expect(normalizeIssueFilter({ match: 'all', conditions }).version).toBe(3);
  });
});
