import { describe, expect, it } from 'vitest';
import { dayNumber, placeMilestones, timelinePosition, timelineRange, timelineTicks } from './timeline';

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

  it('places milestones so that no name meets another milestone or the today line', () => {
    const range = timelineRange(['2026-11-01', '2027-02-28'], '2026-12-26');
    const today = dayNumber('2026-12-26');
    const milestones = [
      { id: 'c', name: 'Polish', target_date: '2027-02-18' },
      { id: 'a', name: 'Private beta', target_date: '2026-12-20' },
      { id: 'b', name: 'Public launch', target_date: '2027-01-24' },
      { id: 'd', name: 'Docs', target_date: '2027-01-25' },
      { id: 'e', name: 'Some day', target_date: null },
    ];
    for (const lane of [290, 326, 940]) {
      const x = (date: string) => (timelinePosition(dayNumber(date) + 0.5, range) / 100) * lane;
      const now = x('2026-12-26');
      const { placed, lines } = placeMilestones(milestones, range, lane, today);
      expect(placed.map((each) => each.id)).toEqual(['a', 'b', 'd', 'c']);
      // Every mark and name as a box on its line.
      const boxes = placed.flatMap((each) => [
        { line: each.line, from: x(each.date) - 7, to: x(each.date) + 7, of: each.id },
        {
          line: each.side === 'below' ? each.line + 1 : each.line,
          from: each.from,
          to: each.from + each.width,
          of: each.id,
        },
      ]);
      for (const each of placed) {
        expect(each.from).toBeGreaterThanOrEqual(0);
        expect(each.from + each.width).toBeLessThanOrEqual(lane);
        expect(now < each.from || now > each.from + each.width).toBe(true);
      }
      for (const [index, box] of boxes.entries()) {
        expect(box.line).toBeLessThan(lines);
        for (const other of boxes.slice(index + 1)) {
          if (other.line !== box.line || other.of === box.of) continue;
          expect(box.to <= other.from || other.to <= box.from).toBe(true);
        }
      }
    }
  });
});
