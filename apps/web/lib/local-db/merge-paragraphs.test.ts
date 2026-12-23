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
    expect(mergeParagraphs(base, text('one', 'mine'), text('theirs', 'two'))).toBe(text('theirs', 'mine'));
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

  it('leaves longer runs of blank lines as they were', () => {
    const spaced = 'one\n\n\n\ntwo';
    expect(mergeParagraphs(spaced, `${spaced}\n\nmine`, spaced)).toBe(`${spaced}\n\nmine`);
  });

  it('says nothing about a text that keeps none of the paragraphs', () => {
    expect(mergeParagraphs(base, 'mine', 'something else')).toBeNull();
  });
});
