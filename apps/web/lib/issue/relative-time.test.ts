import { describe, expect, it } from 'vitest';
import { relativeTime } from './relative-time';

// Local noon, so "yesterday" is the same calendar day in every time zone.
const now = new Date(2026, 11, 12, 12, 0, 0);
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('relativeTime', () => {
  it('says "Just now" for the last minute and for a time slightly ahead of the clock', () => {
    expect(relativeTime(ago(0), now)).toBe('Just now');
    expect(relativeTime(ago(59_000), now)).toBe('Just now');
    expect(relativeTime(ago(-5_000), now)).toBe('Just now');
  });

  it('counts minutes and hours', () => {
    expect(relativeTime(ago(MIN), now)).toBe('1 min ago');
    expect(relativeTime(ago(25 * MIN), now)).toBe('25 min ago');
    expect(relativeTime(ago(2 * HOUR), now)).toBe('2 h ago');
    expect(relativeTime(ago(11 * HOUR), now)).toBe('11 h ago');
  });

  it('says "Yesterday" for the calendar day before, then days, then the date', () => {
    expect(relativeTime(new Date(2026, 11, 11, 8, 0).toISOString(), now)).toBe('Yesterday');
    expect(relativeTime(new Date(2026, 11, 10, 20, 0).toISOString(), now)).toBe('2 d ago');
    expect(relativeTime(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe('Dec 1');
    expect(relativeTime(new Date(2025, 5, 3, 9, 0).toISOString(), now)).toBe('Jun 2025');
  });
});
