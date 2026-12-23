// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeIdentityHint } from '../sync/identity-hint';
import { FakeParser } from '../testing/fake-parser';

const long = (name: string, length = 5_000) => `**${name}** ${'word '.repeat(length / 5)}`;
/** Too long for the page to parse for want of a worker. */
const huge = (name: string) => long(name, 30_000);

/** The modules keep the workers and the trees, so each test loads them anew. */
let trees: typeof import('./trees');
let workers: typeof import('./workers');

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.clear();
  writeIdentityHint('acme', { userId: 'ada', workspaceId: 'acme' });
  FakeParser.started = [];
  vi.stubGlobal('Worker', FakeParser);
  trees = await import('./trees');
  workers = await import('./workers');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('treeNow', () => {
  it('parses a short text at once, and not a long one it does not know', () => {
    expect(trees.treeNow('**a**')?.children).toHaveLength(1);
    expect(trees.treeNow(long('a'))).toBeUndefined();
    expect(FakeParser.started).toEqual([]);
  });

  it('gives the same tree for the same text', () => {
    expect(trees.treeNow('**a**')).toBe(trees.treeNow('**a**'));
  });

  it('parses at once a long text the parser was quick with, after a reload too', async () => {
    trees.parseLater(long('a'), vi.fn());
    FakeParser.last.load();
    FakeParser.last.answer(trees.QUICK_MS);
    vi.resetModules();
    const reloaded = await import('./trees');
    expect(reloaded.treeNow(long('a'))).toBeDefined();
    expect(reloaded.treeNow(long('b'))).toBeUndefined();
  });

  it('leaves short texts for a later turn once the page has parsed for a while', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 60));
    expect(trees.treeNow('one')).toBeDefined();
    expect(trees.treeNow('two')).toBeDefined();
    expect(trees.treeNow('three')).toBeUndefined();
    vi.advanceTimersByTime(0);
    expect(trees.treeNow('three')).toBeDefined();
  });

  it('spreads many trees to draw over several turns', () => {
    const rows = (name: number) => `${name}\n\n${'- a\n'.repeat(400)}`;
    const texts = Array.from({ length: 20 }, (_, i) => rows(i));
    const now = texts.filter((text) => trees.treeNow(text) !== undefined);
    expect(now.length).toBeGreaterThan(0);
    expect(now.length).toBeLessThan(texts.length);

    const later = texts.slice(now.length).map((text) => {
      const listener = vi.fn();
      trees.parseLater(text, listener);
      return listener;
    });
    vi.advanceTimersByTime(0);
    const first = later.filter((listener) => listener.mock.calls.length > 0).length;
    expect(first).toBeLessThan(later.length);
    vi.runAllTimers();
    expect(later.every((listener) => listener.mock.calls.length === 1)).toBe(true);
  });
});

describe('parseLater', () => {
  it('gives the workers the shortest text first, and keeps the trees', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a', 10_000), a);
    trees.parseLater(long('b'), b);
    const parser = FakeParser.last;
    parser.load();
    expect(parser.texts).toEqual([long('b')]);
    parser.answer();
    expect(b).toHaveBeenCalledExactlyOnceWith(trees.treeNow(long('b')));
    parser.answer();
    expect(a).toHaveBeenCalledOnce();
    expect(FakeParser.started).toHaveLength(1);
  });

  it('starts a second worker for the texts behind one that takes long', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    FakeParser.last.load();
    trees.parseLater(long('b'), b);
    expect(FakeParser.started).toHaveLength(1);
    vi.advanceTimersByTime(workers.SLOW_MS);
    expect(FakeParser.started).toHaveLength(2);
    FakeParser.last.load();
    expect(FakeParser.last.texts).toEqual([long('b')]);
    FakeParser.last.answer();
    expect(b).toHaveBeenCalledOnce();
    expect(a).not.toHaveBeenCalled();
  });

  it('ends the worker of a text that takes too long, and shows that text as typed', () => {
    const a = vi.fn();
    trees.parseLater(long('a'), a);
    const first = FakeParser.last;
    first.load();
    vi.advanceTimersByTime(workers.PARSE_LIMIT_MS);
    expect(first.terminated).toBe(true);
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
    expect(trees.treeNow(long('a'))).toBeNull();
  });

  it('does not count the time the worker’s code takes to arrive', () => {
    const a = vi.fn();
    trees.parseLater(long('a'), a);
    vi.advanceTimersByTime(workers.PARSE_LIMIT_MS * 2);
    expect(a).not.toHaveBeenCalled();
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(a.mock.calls[0]?.[0]).not.toBeNull();
  });

  it.each([
    ['fails to load', () => FakeParser.last.onerror?.()],
    ['never arrives', () => vi.advanceTimersByTime(workers.LOAD_LIMIT_MS)],
  ])('parses on the page when the worker %s, and keeps a longer text for the next try', (_name, fail) => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(huge('b'), b);
    fail();
    vi.advanceTimersByTime(1);
    expect(a.mock.calls[0]?.[0]).not.toBeNull();
    expect(a).toHaveBeenCalledOnce();
    expect(b).not.toHaveBeenCalled();
    vi.advanceTimersByTime(trees.RETRY_AFTER_MS[0] ?? 0);
    expect(FakeParser.started).toHaveLength(2);
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(b.mock.calls[0]?.[0]).not.toBeNull();
  });

  it('tries again when the connection returns, and parses new texts on the page until then', () => {
    const [a, b, c] = [vi.fn(), vi.fn(), vi.fn()];
    trees.parseLater(huge('a'), a);
    FakeParser.last.onerror?.();
    trees.parseLater(long('b'), b);
    vi.advanceTimersByTime(0);
    expect(b).toHaveBeenCalledOnce();
    trees.parseLater(huge('c'), c);
    expect(FakeParser.started).toHaveLength(1);
    window.dispatchEvent(new Event('online'));
    FakeParser.last.load();
    FakeParser.last.answer();
    FakeParser.last.answer();
    expect(a).toHaveBeenCalledOnce();
    expect(c).toHaveBeenCalledOnce();
  });

  it('leaves as typed the text a worker died with', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(long('b', 6_000), b);
    FakeParser.last.load();
    FakeParser.last.onerror?.();
    expect(a).toHaveBeenCalledExactlyOnceWith(null);
    expect(b).not.toHaveBeenCalled();
    FakeParser.last.load();
    expect(FakeParser.last.texts).toEqual([long('b', 6_000)]);
  });

  it('does not parse a text nobody waits for any more', () => {
    const b = vi.fn();
    trees.parseLater(long('a'), vi.fn());
    trees.parseLater(long('b', 6_000), b)();
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(FakeParser.last.texts).toEqual([long('a')]);
    expect(b).not.toHaveBeenCalled();
  });

  it('parses ahead of need with a worker only', () => {
    trees.parseAhead(long('a'));
    expect(FakeParser.started).toHaveLength(1);
    FakeParser.last.load();
    FakeParser.last.answer();
    expect(trees.treeNow(long('a'))).toBeDefined();
    vi.stubGlobal('Worker', undefined);
    trees.parseAhead(long('b'));
    vi.runAllTimers();
    expect(trees.treeNow(long('b'))).toBeUndefined();
  });

  it('parses on the page where there are no workers, up to a length', () => {
    vi.stubGlobal('Worker', undefined);
    const [a, b] = [vi.fn(), vi.fn()];
    trees.parseLater(long('a'), a);
    trees.parseLater(huge('b'), b);
    expect(b).toHaveBeenCalledExactlyOnceWith(null);
    vi.advanceTimersByTime(0);
    expect(a.mock.calls[0]?.[0]).not.toBeNull();
  });
});
