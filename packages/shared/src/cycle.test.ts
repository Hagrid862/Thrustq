import { describe, expect, it } from 'vitest';
import {
  addDays,
  currentCycleDates,
  cycleCooldownWeeksSchema,
  cycleEndsOn,
  cycleLabel,
  cycleLengthWeeksSchema,
  cycleStartWeekdaySchema,
  daysBetween,
  nextCycleDates,
  onOrAfterWeekday,
  onOrBeforeWeekday,
  utcDate,
  weekdayOf,
} from './cycle.js';

// 2026-12-16 is a Wednesday.
describe('cycle dates', () => {
  it('counts days and weekdays in UTC, across months and years', () => {
    expect(weekdayOf('2026-12-16')).toBe(3);
    expect(weekdayOf('2026-12-13')).toBe(0);
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(utcDate(new Date('2026-12-16T23:59:59.999Z'))).toBe('2026-12-16');
  });

  it('keeps the years below 100 as they are', () => {
    expect(addDays('0050-01-01', 1)).toBe('0050-01-02');
    expect(addDays('0099-12-31', 1)).toBe('0100-01-01');
    expect(daysBetween('0099-12-31', '0100-01-01')).toBe(1);
  });

  it('finds the start day on or around a date', () => {
    expect(onOrBeforeWeekday('2026-12-16', 1)).toBe('2026-12-14');
    expect(onOrBeforeWeekday('2026-12-14', 1)).toBe('2026-12-14');
    expect(onOrAfterWeekday('2026-12-16', 1)).toBe('2026-12-21');
    expect(onOrAfterWeekday('2026-12-21', 1)).toBe('2026-12-21');
    expect(onOrBeforeWeekday('2026-12-16', 0)).toBe('2026-12-13');
  });

  it('ends a cycle on the day before the next one could start', () => {
    expect(cycleEndsOn('2026-12-14', 1)).toBe('2026-12-20');
    expect(cycleEndsOn('2026-12-14', 2)).toBe('2026-12-27');
    expect(cycleEndsOn('2026-12-14', 4)).toBe('2027-01-10');
  });

  it('puts the current cycle on the latest start day and the next one right after it', () => {
    const settings = { lengthWeeks: 2, startWeekday: 1 };
    expect(currentCycleDates('2026-12-16', settings)).toEqual({ startsOn: '2026-12-14', endsOn: '2026-12-27' });
    // On the start day itself the cycle starts today. There is no fixed grid of cycles: with no cycle running, the
    // new one starts on the latest start day, even if a 2-week cycle from a week before would still have run.
    expect(currentCycleDates('2026-12-14', settings)).toEqual({ startsOn: '2026-12-14', endsOn: '2026-12-27' });
    expect(currentCycleDates('2026-12-27', settings)).toEqual({ startsOn: '2026-12-21', endsOn: '2027-01-03' });
    expect(nextCycleDates('2026-12-27', settings)).toEqual({ startsOn: '2026-12-28', endsOn: '2027-01-10' });
  });

  it('starts the next cycle on the next start day when the previous one ended off the grid', () => {
    // Ended on a Tuesday; the start day is Monday: the Wednesday to Sunday between belong to no cycle.
    expect(nextCycleDates('2026-12-15', { lengthWeeks: 1, startWeekday: 1 })).toEqual({
      startsOn: '2026-12-21',
      endsOn: '2026-12-27',
    });
  });

  it('limits the settings', () => {
    expect([0, 1, 8, 9].map((n) => cycleLengthWeeksSchema.safeParse(n).success)).toEqual([false, true, true, false]);
    expect([-1, 0, 4, 5].map((n) => cycleCooldownWeeksSchema.safeParse(n).success)).toEqual([false, true, true, false]);
    expect([-1, 0, 6, 7].map((n) => cycleStartWeekdaySchema.safeParse(n).success)).toEqual([false, true, true, false]);
    expect(cycleLengthWeeksSchema.safeParse(1.5).success).toBe(false);
  });
});

describe('cooldown', () => {
  it('leaves the weeks between a cycle and the next, then waits for the start day', () => {
    const settings = { lengthWeeks: 2, startWeekday: 1, cooldownWeeks: 1 };
    // Ends on Sunday 12-27: a week off, then Monday 01-04.
    expect(nextCycleDates('2026-12-27', settings)).toEqual({ startsOn: '2027-01-04', endsOn: '2027-01-17' });
    expect(daysBetween('2027-01-04', '2027-01-17')).toBe(13);
  });
});

describe('cycleLabel', () => {
  it('reads the name, or "Cycle {number}" without one', () => {
    expect(cycleLabel({ number: 5, name: null })).toBe('Cycle 5');
    expect(cycleLabel({ number: 5, name: 'Launch' })).toBe('Launch');
  });
});
