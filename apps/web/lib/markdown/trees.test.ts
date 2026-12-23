// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeParser } from '../testing/fake-parser';

const long = (name: string) => `**${name}** ${'word '.repeat(1_000)}`;

/** The module keeps the worker and the trees, so each test loads it anew. */
let trees: typeof import('./trees');

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeParser.started = [];
  vi.stubGlobal('Worker', FakeParser);
  trees = await import('./trees');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('treeNow', () => {
  it('parses a short text at once, and not a long one', () => {
    expect(trees.treeNow('**a**')?.children).toHaveLength(1);
    expect(trees.treeNow(long('a'))).toBeUndefined();
    expect(FakeParser.started).toEqual([]);
  });

  it('gives the same tree for the same text', () => {
    expect(trees.treeNow('**a**')).toBe(trees.treeNow('**a**'));
  });

  it('leaves short texts to the worker once the page has parsed for a while', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 60));
    expect(trees.treeNow('one')).toBeDefined();
    expect(trees.treeNow('two')).toBeDefined();
    expect(trees.treeNow('three')).toBeUndefined();
    // A tree already made costs nothing.
    expect(trees.treeNow('one')).toBeDefined();
    // The page was free again.
    vi.advanceTimersByTime(0);
    expect(trees.treeNow('three')).toBeDefined();
    vi.restoreAllMocks();
  });

  it('parses a short text on the page when there is no worker', () => {
    vi.stubGlobal('Worker', undefined);
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 500));
    expect(trees.treeNow('one')).toBeDefined();
    expect(trees.treeNow('two')).toBeDefined();
    vi.restoreAllMocks();
  });
});

describe('parseLater', () => {
  it('gives one text at a time to one worker, and keeps the trees', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(long('b'), b);
    const parser = FakeParser.last;
    expect(parser.texts).toEqual([]);
    parser.load();
    expect(parser.texts).toEqual([long('a')]);
    parser.answer();
    expect(a).toHaveBeenCalledExactlyOnceWith(trees.treeNow(long('a')));
    parser.answer();
    expect(b).toHaveBeenCalledExactlyOnceWith(trees.treeNow(long('b')));
    expect(FakeParser.started).toHaveLength(1);
  });

  it('ends the worker of a text that takes too long, shows that text as typed and goes on with the next', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(long('b'), b);
    const first = FakeParser.last;
    first.load();
    vi.advanceTimersByTime(trees.PARSE_LIMIT_MS);
    expect(first.terminated).toBe(true);
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
    expect(trees.treeNow(long('a'))).toBeNull();
    const second = FakeParser.last;
    expect(second).not.toBe(first);
    second.load();
    expect(second.texts).toEqual([long('b')]);
    second.answer();
    expect(b.mock.calls[0]?.[0]).not.toBeNull();
  });

  it('does not count the time the worker’s code takes to arrive', () => {
    const a = vi.fn();
    trees.parseLater(long('a'), a);
    vi.advanceTimersByTime(trees.PARSE_LIMIT_MS * 2);
    expect(a).not.toHaveBeenCalled();
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(a.mock.calls[0]?.[0]).not.toBeNull();
  });

  it.each([
    ['fails to load', (parser: FakeParser) => parser.onerror?.()],
    ['never arrives', () => vi.advanceTimersByTime(30_000)],
  ])('shows the texts as typed when the worker %s, and tries again the next time', (_name, fail) => {
    const a = vi.fn();
    trees.parseLater(long('a'), a);
    fail(FakeParser.last);
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
    expect(trees.treeNow(long('a'))).toBeUndefined();
    trees.parseLater(long('a'), a);
    expect(FakeParser.started).toHaveLength(2);
  });

  it('leaves as typed the text a worker died with', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(long('b'), b);
    FakeParser.last.load();
    FakeParser.last.onerror?.();
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
    expect(b).not.toHaveBeenCalled();
    FakeParser.last.load();
    expect(FakeParser.last.texts).toEqual([long('b')]);
  });

  it('does not parse a text nobody waits for any more', () => {
    const b = vi.fn();
    trees.parseLater(long('a'), vi.fn());
    trees.parseLater(long('b'), b)();
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(FakeParser.last.texts).toEqual([long('a')]);
    expect(b).not.toHaveBeenCalled();
  });

  it('answers at once when there is no worker', () => {
    vi.stubGlobal('Worker', undefined);
    const a = vi.fn();
    trees.parseLater(long('a'), a);
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
  });
});
