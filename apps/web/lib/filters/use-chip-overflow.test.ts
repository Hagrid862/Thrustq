import { describe, expect, it } from 'vitest';
import { overflowCount } from './use-chip-overflow';

describe('overflowCount', () => {
  it('counts the items on a line after the first', () => {
    expect(overflowCount([4, 4, 4, 34, 34])).toBe(2);
    expect(overflowCount([4, 34, 64])).toBe(2);
  });

  it('is zero when everything is on the first line, or there is nothing', () => {
    expect(overflowCount([4, 4, 4])).toBe(0);
    expect(overflowCount([])).toBe(0);
    expect(overflowCount([0])).toBe(0);
  });

  it('counts from the first line it is given, when nothing counted is on it', () => {
    expect(overflowCount([34, 34, 34], 4)).toBe(3);
  });
});
