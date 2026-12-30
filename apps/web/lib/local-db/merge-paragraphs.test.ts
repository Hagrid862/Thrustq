import { describe, expect, it } from 'vitest';
import { mergeParagraphs } from './merge-paragraphs';

const text = (...parts: string[]) => parts.join('\n\n');

describe('merging two texts by paragraph', () => {
  const base = text('one', 'two');

  it('removes what one side removed while the other added after it', () => {
    expect(mergeParagraphs(base, 'one', text('one', 'two', 'three'))).toBe(text('one', 'three'));
  });

  it('keeps one version of what one side edited while the other added after it', () => {
    expect(mergeParagraphs(base, text('one', 'two, edited'), text('one', 'two', 'three'))).toBe(
      text('one', 'two, edited', 'three'),
    );
  });

  it('takes both edits of different paragraphs', () => {
    expect(mergeParagraphs(base, text('one', 'mine'), text('one, theirs', 'two'))).toBe(text('one, theirs', 'mine'));
  });

  it('keeps both versions of a paragraph theirs rewrote', () => {
    expect(mergeParagraphs(base, text('one', 'mine'), text('theirs', 'two'))).toBe(text('theirs', 'one', 'mine'));
  });

  it('keeps both versions of a paragraph both edited', () => {
    expect(mergeParagraphs(base, text('one', 'mine'), text('one', 'theirs'))).toBe(text('one', 'theirs', 'mine'));
  });

  it('keeps both additions at one place, and one of the same addition', () => {
    expect(mergeParagraphs(base, text('one', 'two', 'a'), text('one', 'two', 'b'))).toBe(text('one', 'two', 'b', 'a'));
    expect(mergeParagraphs(base, text('one', 'two', 'a'), text('one', 'two', 'a'))).toBe(text('one', 'two', 'a'));
  });

  it('keeps an edited paragraph the other side removed', () => {
    expect(mergeParagraphs(base, 'one', text('one', 'theirs'))).toBe(text('one', 'theirs'));
  });

  it.each([
    ['lacks it', text('one', 'two, edited')],
    ['has something else in its place', text('one', 'two, edited', 'something else')],
  ])('keeps a paragraph of mine that theirs %s', (_, theirs) => {
    const read = text('one', 'two, edited', 'by a colleague');
    const merged = mergeParagraphs(read, text(read, 'typed here'), theirs);
    expect(merged).toContain('by a colleague');
    expect(merged).toContain('typed here');
  });

  it('does not repeat a paragraph theirs only moved', () => {
    expect(mergeParagraphs(text('one', 'two', 'three'), text('one', 'two', 'three'), text('two', 'three', 'one'))).toBe(
      text('two', 'three', 'one'),
    );
  });

  it('leaves longer runs of blank lines as they were', () => {
    const spaced = 'one\n\n\n\ntwo';
    expect(mergeParagraphs(spaced, `${spaced}\n\nmine`, spaced)).toBe(`${spaced}\n\nmine`);
  });

  it('says nothing about a text that keeps none of the paragraphs', () => {
    expect(mergeParagraphs(base, 'mine', 'something else')).toBeNull();
  });
});
