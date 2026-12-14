import { describe, expect, it } from 'vitest';
import { avatarColor, avatarColors, initials } from './avatar';

describe('avatarColor', () => {
  // Pinned: changing the hash would recolor every person.
  it.each([
    ['', '06'],
    ['a', '13'],
    ['foobar', '09'],
  ])('maps %o to avatar/%s', (userId, color) => {
    expect(avatarColor(userId)).toBe(color);
  });

  it('reaches all 16 swatches', () => {
    const used = new Set(Array.from({ length: 500 }, (_, index) => avatarColor(`user-${index}`)));
    expect(used.size).toBe(avatarColors.length);
  });
});

describe('initials', () => {
  it.each([
    ['Ana Kowalska', 'AK'],
    ['Ben Lee', 'BL'],
    ['ana', 'A'],
    ['  Dan  de la  Ruiz ', 'DR'],
    ['Łukasz Żak', 'ŁŻ'],
    ['', ''],
  ])('%o is %o', (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});
