import { describe, expect, it } from 'vitest';
import { timeChoices, timeLabel, toLocalInput } from './times';

// Built from local parts, so the expectations hold in any time zone.
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute);
const choice = (now: Date, id: string) => timeChoices(now).find((entry) => entry.id === id)?.at;

describe('the times offered for a snooze or a reminder (#704)', () => {
  it('offers an hour, tomorrow morning, next Monday morning and a month', () => {
    // A Thursday.
    const now = at(12, 24, 16, 30);
    expect(timeChoices(now).map((entry) => entry.label)).toEqual(['In 1 hour', 'Tomorrow', 'Next week', 'In 1 month']);
    expect(choice(now, 'hour')).toEqual(at(12, 24, 17, 30));
    expect(choice(now, 'tomorrow')).toEqual(at(12, 25, 9));
    expect(choice(now, 'week')).toEqual(at(12, 28, 9));
    expect(choice(now, 'month')).toEqual(new Date(2027, 0, 24, 9));
  });

  it('takes the Monday of the week after on a Monday and on a Sunday', () => {
    expect(choice(at(12, 28), 'week')).toEqual(new Date(2027, 0, 4, 9));
    expect(choice(at(12, 27), 'week')).toEqual(at(12, 28, 9));
  });

  it('takes the last day of a shorter month', () => {
    expect(choice(at(1, 31), 'month')).toEqual(at(2, 28, 9));
  });

  it('says the day and the time, with the year only when it is another one', () => {
    const now = at(12, 24);
    expect(timeLabel(at(12, 24, 14), now)).toBe('Today, 14:00');
    expect(timeLabel(at(12, 25, 9), now)).toBe('Tomorrow, 09:00');
    expect(timeLabel(at(12, 30, 9), now)).toBe('Dec 30, 09:00');
    expect(timeLabel(new Date(2027, 0, 4, 9), now)).toBe('Jan 4, 2027, 09:00');
  });

  it('writes a moment as the value of a date and time field', () => {
    expect(toLocalInput(at(1, 5, 7, 3))).toBe('2026-01-05T07:03');
  });
});
