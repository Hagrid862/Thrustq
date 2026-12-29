// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { type EverPresent, mergeEntries, useEverPresent } from './use-ever-present';

const keyOf = (item: string) => item;
const shown = (entries: readonly EverPresent<string>[]) =>
  entries.map((entry) => `${entry.key}${entry.present ? '' : ' gone'}${entry.added ? ' new' : ''}`);
const first = (items: string[]) => items.map((item) => ({ key: item, item, present: true, added: false }));

describe('mergeEntries', () => {
  it('keeps what left where it was', () => {
    expect(shown(mergeEntries(first(['a', 'b', 'c']), ['a', 'c'], keyOf))).toEqual(['a', 'b gone new', 'c']);
    expect(shown(mergeEntries(first(['a', 'b', 'c']), ['c'], keyOf))).toEqual(['a gone new', 'b gone new', 'c']);
  });

  it('marks what came later', () => {
    expect(shown(mergeEntries(first(['a', 'c']), ['a', 'b', 'c'], keyOf))).toEqual(['a', 'b new', 'c']);
  });

  it('brings back what left, as new', () => {
    const without = mergeEntries(first(['a', 'b']), ['a'], keyOf);
    expect(shown(mergeEntries(without, ['a', 'b'], keyOf))).toEqual(['a', 'b new']);
  });
});

describe('useEverPresent', () => {
  it('starts over, with nothing new, when the reset key changes', () => {
    const { result, rerender } = renderHook(({ items, resetKey }) => useEverPresent(items, keyOf, resetKey), {
      initialProps: { items: ['a', 'b'], resetKey: 1 },
    });
    rerender({ items: ['b'], resetKey: 1 });
    expect(shown(result.current)).toEqual(['a gone new', 'b']);
    rerender({ items: ['c', 'd'], resetKey: 2 });
    expect(shown(result.current)).toEqual(['c', 'd']);
  });
});
