import { describe, expect, it } from 'vitest';
import {
  applyEdit,
  continueList,
  type Edit,
  indentLines,
  linkOnPaste,
  mapOffset,
  type Selection,
  toggleWrap,
} from './markdown-editing';

/** Text with `|` for the caret, or `[` and `]` around a selection. */
function parse(marked: string): { text: string; selection: Selection } {
  const caret = marked.indexOf('|');
  if (caret !== -1) return { text: marked.replace('|', ''), selection: { start: caret, end: caret } };
  const start = marked.indexOf('[');
  const end = marked.indexOf(']') - 1;
  return { text: marked.replace('[', '').replace(']', ''), selection: { start, end } };
}

function show(text: string, edit: Edit | null) {
  if (!edit) return null;
  const next = applyEdit(text, edit);
  const { start, end } = edit.selection;
  if (start === end) return `${next.slice(0, start)}|${next.slice(start)}`;
  return `${next.slice(0, start)}[${next.slice(start, end)}]${next.slice(end)}`;
}

const run = (marked: string, operation: (text: string, selection: Selection) => Edit | null) => {
  const { text, selection } = parse(marked);
  return show(text, operation(text, selection));
};

describe('toggleWrap', () => {
  const bold = (text: string, selection: Selection) => toggleWrap(text, selection, '**');

  it('wraps the selection and keeps it selected', () => {
    expect(run('Fix [the redirect] now', bold)).toBe('Fix **[the redirect]** now');
  });

  it('leaves whitespace at the ends outside the markers', () => {
    expect(run('Fix [word ]now', bold)).toBe('Fix **[word]** now');
  });

  it('inserts a pair around the caret with nothing selected', () => {
    expect(run('Fix |', bold)).toBe('Fix **|**');
  });

  it('unwraps a selection that is wrapped, inside or just outside', () => {
    expect(run('Fix [**bold**] now', bold)).toBe('Fix [bold] now');
    expect(run('Fix **[bold]** now', bold)).toBe('Fix [bold] now');
  });

  it('works with single-character markers', () => {
    expect(run('[code]', (t, s) => toggleWrap(t, s, '`'))).toBe('`[code]`');
    expect(run('_[it]_', (t, s) => toggleWrap(t, s, '_'))).toBe('[it]');
  });
});

describe('continueList', () => {
  it('continues bullets, numbers, tasks and quotes', () => {
    expect(run('- one|', continueList)).toBe('- one\n- |');
    expect(run('  * nested|', continueList)).toBe('  * nested\n  * |');
    expect(run('9. nine|', continueList)).toBe('9. nine\n10. |');
    expect(run('1) one|', continueList)).toBe('1) one\n2) |');
    expect(run('- [x] done|', continueList)).toBe('- [x] done\n- [ ] |');
    expect(run('> quoted|', continueList)).toBe('> quoted\n> |');
  });

  it('splits an item at the caret', () => {
    expect(run('- one| two', continueList)).toBe('- one\n- | two');
  });

  it('ends the list on an empty item', () => {
    expect(run('- one\n- |', continueList)).toBe('- one\n\n|');
    expect(run('- one\n- [ ] |', continueList)).toBe('- one\n\n|');
  });

  it('leaves Enter alone outside a list or before the marker', () => {
    expect(run('Plain text|', continueList)).toBeNull();
    expect(run('|- one', continueList)).toBeNull();
    expect(run('-not a list|', continueList)).toBeNull();
    expect(run('**bold**|', continueList)).toBeNull();
  });
});

describe('indentLines', () => {
  const indent = (text: string, selection: Selection) => indentLines(text, selection, 1);
  const outdent = (text: string, selection: Selection) => indentLines(text, selection, -1);

  it('nests a bullet under the text of the item above', () => {
    expect(run('- one\n- two|', indent)).toBe('- one\n  - two|');
  });

  it('nests under a numbered item by its marker width', () => {
    expect(run('1. one\n- t|wo', indent)).toBe('1. one\n   - t|wo');
  });

  it('indents every selected line as one edit and keeps the selection on its text', () => {
    expect(run('- a\n[- b\n- c]', indent)).toBe('- a\n  [- b\n  - c]');
  });

  it('does not take the line after a selection that ends at its start', () => {
    expect(run('[a\n]b', indent)).toBe('  [a\n]b');
  });

  it('outdents one level, and nothing when there is no indent', () => {
    expect(run('- one\n  - t|wo', outdent)).toBe('- one\n- t|wo');
    expect(run('1. one\n   1. t|wo', outdent)).toBe('1. one\n1. t|wo');
    expect(run('\t- t|ab', outdent)).toBe('- t|ab');
    expect(run('- t|op', outdent)).toBeNull();
  });

  it('moves a caret inside removed indentation to the line start', () => {
    expect(run('- a\n |- b', outdent)).toBe('- a\n|- b');
  });
});

describe('linkOnPaste', () => {
  it('makes a link from selected text and a pasted URL', () => {
    const { text, selection } = parse('See [the docs] here');
    expect(show(text, linkOnPaste(text, selection, ' https://example.com/a?b=1 '))).toBe(
      'See [the docs](https://example.com/a?b=1)| here',
    );
  });

  it('escapes the brackets of the text and the parentheses and `]` of the URL, so the link stays one link', () => {
    // The whole text is selected; the pasted URL is the second item.
    const cases: [string, string, string][] = [
      ['a] b]', 'https://example.com', '[a\\] b\\]](https://example.com)|'],
      ['a [b] c', 'https://example.com', '[a \\[b\\] c](https://example.com)|'],
      ['docs', 'https://en.wikipedia.org/wiki/Foo_(bar)', '[docs](https://en.wikipedia.org/wiki/Foo_\\(bar\\))|'],
      ['docs', 'https://example.com/a(b', '[docs](https://example.com/a\\(b)|'],
      ['docs', 'http://[::1]:3000/a]b', '[docs](http://[::1\\]:3000/a\\]b)|'],
      // A backslash in a pasted URL is literal, so it is escaped too, before a parenthesis or at the end.
      ['docs', 'https://example.com/a\\(b)', '[docs](https://example.com/a\\\\\\(b\\))|'],
      ['docs', 'https://example.com/a\\', '[docs](https://example.com/a\\\\)|'],
      // Already escaped link text stays as it is; a backslash at the end would escape the closing `]`.
      ['a\\] b', 'https://example.com', '[a\\] b](https://example.com)|'],
      ['a\\', 'https://example.com', '[a\\\\](https://example.com)|'],
    ];
    for (const [selected, pasted, expected] of cases) {
      const selection = { start: 0, end: selected.length };
      expect(show(selected, linkOnPaste(selected, selection, pasted)), selected).toBe(expected);
    }
  });

  it('pastes normally otherwise', () => {
    const cases: [string, string][] = [
      ['See |', 'https://example.com'],
      ['See [docs]', 'not a url'],
      ['See [docs]', 'javascript:alert(1)'],
      ['See [https://a.com]', 'https://b.com'],
      ['See [two\nlines]', 'https://example.com'],
    ];
    for (const [marked, pasted] of cases) {
      const { text, selection } = parse(marked);
      expect(linkOnPaste(text, selection, pasted)).toBeNull();
    }
  });
});

describe('mapOffset', () => {
  it('keeps offsets before a change, moves those after it with their text', () => {
    const before = 'Hello world';
    const after = 'Hello brave new world';
    expect(mapOffset(before, after, 3)).toBe(3);
    expect(mapOffset(before, after, 8)).toBe(18);
    expect(mapOffset(before, after, before.length)).toBe(after.length);
  });

  it('puts an offset inside a replaced part at its end', () => {
    expect(mapOffset('abcXYZdef', 'abc12def', 4)).toBe(5);
  });

  it('is unchanged for the same text', () => {
    expect(mapOffset('same', 'same', 2)).toBe(2);
  });
});
