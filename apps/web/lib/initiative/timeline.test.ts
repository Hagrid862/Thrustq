import { describe, expect, it } from 'vitest';
import { dayNumber, timelinePosition, timelineRange, timelineTicks } from './timeline';

// #709: the time axis of the timeline.

describe('timeline', () => {
  it('counts calendar days', () => {
    expect(dayNumber('2027-03-01') - dayNumber('2027-02-28')).toBe(1);
  });

  it('covers whole months around the dates and today', () => {
    const range = timelineRange(['2026-11-20', '2027-04-02'], '2026-12-24');
    expect(range).toEqual({ start: dayNumber('2026-11-01'), end: dayNumber('2027-05-01') });
    expect(timelinePosition(range.start, range)).toBe(0);
    expect(timelinePosition(range.end, range)).toBe(100);
  });

  it('shows three months when there is nothing else', () => {
    expect(timelineRange([], '2026-12-24')).toEqual({ start: dayNumber('2026-12-01'), end: dayNumber('2027-03-01') });
  });

  it('marks months, then quarters, then years', () => {
    const marks = (from: string, to: string) => timelineTicks(timelineRange([from, to], from)).map((t) => t.label);
    expect(marks('2026-12-05', '2027-02-01')).toEqual(['Dec 2026', 'Jan 2027', 'Feb 2027']);
    // February is two months before April, too close for two labels: the first mark is April.
    expect(marks('2026-02-01', '2027-11-30')).toEqual([
      'Apr 2026',
      'Jul 2026',
      'Oct 2026',
      'Jan 2027',
      'Apr 2027',
      'Jul 2027',
      'Oct 2027',
    ]);
    expect(marks('2026-03-01', '2031-01-01')).toEqual([
      'Mar 2026',
      'Jan 2027',
      'Jan 2028',
      'Jan 2029',
      'Jan 2030',
      'Jan 2031',
    ]);
  });

  it('keeps the marks few for a date typed wrong', () => {
    expect(timelineTicks(timelineRange(['9999-01-01'], '2026-12-24')).length).toBeLessThan(30);
  });
});
