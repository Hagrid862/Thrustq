import { describe, expect, it } from 'vitest';
import { fold } from './fold';

describe('fold', () => {
  it('drops case and accents', () => {
    expect(fold('Ána Kowalska')).toBe('ana kowalska');
    expect(fold('Crème')).toBe('creme');
  });

  it('folds the letters that have no decomposition', () => {
    expect(fold('Łódź')).toBe('lodz');
    expect(fold('Ørsted Đurđević')).toBe('orsted durdevic');
  });

  it('keeps the characters that are not accents, so "^" is not an empty query', () => {
    expect(fold('^')).toBe('^');
    expect(fold('`')).toBe('`');
  });
});
