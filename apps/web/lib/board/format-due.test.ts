import { describe, expect, it } from 'vitest';
import { dueLabel } from './format-due';

const now = new Date(2026, 11, 8);

describe('dueLabel', () => {
  it('writes the day of this year without the year', () => {
    expect(dueLabel('2026-12-12', now)).toBe('Dec 12');
    expect(dueLabel('2026-01-01', now)).toBe('Jan 1');
  });

  it('adds the year for another one', () => {
    expect(dueLabel('2027-03-02', now)).toBe('Mar 2, 2027');
  });

  it('is a calendar day: the time zone does not move it', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    try {
      expect(dueLabel('2026-12-12', now)).toBe('Dec 12');
    } finally {
      process.env.TZ = previous;
    }
  });

  it('gives back what it cannot read', () => {
    expect(dueLabel('soon', now)).toBe('soon');
  });
});
