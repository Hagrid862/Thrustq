import { describe, expect, it } from 'vitest';
import { diffLines } from './line-diff';

const summary = (current: string, mine: string) =>
  diffLines(current, mine).map(({ kind, text }) => `${{ same: ' ', removed: '-', added: '+' }[kind]}${text}`);

describe('diffLines', () => {
  it('marks identical text as unchanged', () => {
    expect(summary('a\nb', 'a\nb')).toEqual([' a', ' b']);
  });

  it('keeps the shared lines and marks what only one side has', () => {
    expect(summary('one\ntwo\nthree', 'one\n2\nthree\nfour')).toEqual([' one', '-two', '+2', ' three', '+four']);
  });

  it('handles an empty side', () => {
    expect(summary('', 'a\nb')).toEqual(['+a', '+b']);
    expect(summary('a\nb', '')).toEqual(['-a', '-b']);
    expect(summary('', '')).toEqual([]);
  });

  it('finds a shared line between changed ones', () => {
    expect(summary('a\nx\nb\ny\nc', 'a\nb\nc')).toEqual([' a', '-x', ' b', '-y', ' c']);
  });

  it('does not build a huge table for two long texts with nothing in common', () => {
    const current = Array.from({ length: 3000 }, (_, index) => `old ${index}`).join('\n');
    const mine = Array.from({ length: 3000 }, (_, index) => `new ${index}`).join('\n');
    const lines = diffLines(current, mine);
    expect(lines).toHaveLength(6000);
    expect(lines.filter((line) => line.kind === 'removed')).toHaveLength(3000);
  });
});
