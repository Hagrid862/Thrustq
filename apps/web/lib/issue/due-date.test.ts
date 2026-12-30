import { describe, expect, it } from 'vitest';
import { dueDatePresets, isOverdue, localDay, parseDueDate } from './due-date';

// A Wednesday.
const TODAY = '2026-12-23';

describe('dueDatePresets', () => {
  it('names today, tomorrow, Friday, a week and a month on', () => {
    expect(dueDatePresets(TODAY)).toEqual([
      { label: 'Today', date: '2026-12-23' },
      { label: 'Tomorrow', date: '2026-12-24' },
      { label: 'End of this week', date: '2026-12-25' },
      { label: 'In one week', date: '2026-12-30' },
      { label: 'In one month', date: '2027-01-23' },
    ]);
  });

  it('gives one day one name', () => {
    // Thursday: the end of the week is tomorrow. Friday: it is today.
    expect(dueDatePresets('2026-12-24').map((preset) => preset.label)).not.toContain('End of this week');
    expect(dueDatePresets('2026-12-25').map((preset) => preset.label)).not.toContain('End of this week');
  });

  it('keeps a month on inside the next month', () => {
    expect(dueDatePresets('2027-01-31').at(-1)).toEqual({ label: 'In one month', date: '2027-02-28' });
  });
});

describe('parseDueDate', () => {
  it.each([
    ['2027-03-04', '2027-03-04'],
    ['today', '2026-12-23'],
    ['Tomorrow', '2026-12-24'],
    ['fri', '2026-12-25'],
    ['next friday', '2026-12-25'],
    // The same weekday is a week away, not today.
    ['wednesday', '2026-12-30'],
    ['dec 31', '2026-12-31'],
    ['31 december', '2026-12-31'],
    ['Jan 5', '2027-01-05'],
    ['dec 1', '2027-12-01'],
    ['march 3, 2028', '2028-03-03'],
    ['feb 29', '2028-02-29'],
    ['in 3 days', '2026-12-26'],
    ['2 weeks', '2027-01-06'],
    ['in 1 month', '2027-01-23'],
  ])('reads %s', (text, date) => {
    expect(parseDueDate(text, TODAY)).toBe(date);
  });

  it.each(['', 'soon', 'fr', 'feb 30', '2027-02-30', 'dec', '12/31', '31'])('does not guess %j', (text) => {
    expect(parseDueDate(text, TODAY)).toBeNull();
  });
});

describe('isOverdue', () => {
  it('is a passed date of open work', () => {
    expect(isOverdue('2026-12-22', 'todo', TODAY)).toBe(true);
    expect(isOverdue(TODAY, 'todo', TODAY)).toBe(false);
    expect(isOverdue('2026-12-22', 'done', TODAY)).toBe(false);
    expect(isOverdue('2026-12-22', 'canceled', TODAY)).toBe(false);
    expect(isOverdue(null, 'todo', TODAY)).toBe(false);
  });

  it('counts the day where the person is', () => {
    const noon = new Date(2026, 11, 23, 12).getTime();
    expect(localDay(noon)).toBe(TODAY);
  });
});
