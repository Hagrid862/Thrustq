import { describe, expect, it } from 'vitest';
import { commentLine } from './comment-line';
import { inboxGroupOf, inboxItems, inboxLayout } from './layout';

const now = new Date(2026, 11, 15, 9);
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();

describe('the days of the Inbox', () => {
  it('goes by calendar days, not by hours passed', () => {
    expect(inboxGroupOf(at(15, 0), now)).toBe('today');
    expect(inboxGroupOf(at(16), now)).toBe('today');
    expect(inboxGroupOf(at(14, 23), now)).toBe('yesterday');
    expect(inboxGroupOf(at(13), now)).toBe('week');
    expect(inboxGroupOf(at(9), now)).toBe('week');
    expect(inboxGroupOf(at(8), now)).toBe('older');
  });

  it('puts a heading with its count before the rows of each day', () => {
    const items = inboxItems(['a', 'b', 'c'], [at(15, 8), at(15, 7), at(1)], now);
    expect(items.map((item) => item.key)).toEqual(['group:today', 'a', 'b', 'group:older', 'c']);
    expect(items.map((item) => (item.kind === 'heading' ? item.count : null))).toEqual([2, null, null, 1, null]);
    // The room above a heading is not for the first one.
    expect(inboxLayout(items, { row: 56, heading: 32, above: 8, under: 2 }).offsets).toEqual([
      0, 34, 90, 146, 188, 244,
    ]);
  });
});

describe('commentLine', () => {
  it('leaves the words of a comment, on one line', () => {
    expect(commentLine('Hi [@Ana](mention:1), see **this** `code`\n\n- [x] one\n> two ![pic](/a.png)')).toBe(
      'Hi @Ana, see this code one two',
    );
  });

  it('cuts a long one', () => {
    expect(commentLine('a'.repeat(1000))).toHaveLength(241);
  });
});
