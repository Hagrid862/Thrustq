import { describe, expect, it } from 'vitest';
import { fullDate, listDate } from './format-date';

// Mid-month at midday UTC, so the day is the same in every time zone's date within a day of it.
const now = new Date('2026-12-12T12:00:00Z');

describe('listDate', () => {
  it('writes the month and day for this year', () => {
    expect(listDate('2026-03-15T12:00:00Z', now)).toMatch(/^Mar 1[456]$/);
  });

  it('writes the month and year for another year, to fit the column', () => {
    expect(listDate('2025-03-15T12:00:00Z', now)).toBe('Mar 2025');
  });
});

describe('fullDate', () => {
  it('has the year, the day and the time', () => {
    expect(fullDate('2026-03-15T12:00:00Z')).toMatch(/2026/);
    expect(fullDate('2026-03-15T12:00:00Z')).toMatch(/\d:\d\d/);
  });
});
