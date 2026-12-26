import { describe, expect, it } from 'vitest';
import { inboxSection } from './sections';

const now = new Date(2026, 11, 26, 9);
const at = (month: number, day: number, hour = 23) => new Date(2026, month - 1, day, hour).toISOString();

describe('inboxSection', () => {
  it('groups by the calendar day', () => {
    expect(inboxSection(at(12, 26, 0), now)).toBe('Today');
    expect(inboxSection(at(12, 25), now)).toBe('Yesterday');
    expect(inboxSection(at(12, 20), now)).toBe('Last 7 days');
    expect(inboxSection(at(12, 19), now)).toBe('Last 30 days');
    expect(inboxSection(at(11, 27), now)).toBe('Last 30 days');
    expect(inboxSection(at(11, 26), now)).toBe('Older');
  });
});
