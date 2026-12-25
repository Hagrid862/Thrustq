import { describe, expect, it } from 'vitest';
import { parseMentions } from '../../../packages/shared/src/mention.ts';
import { adfAddressCases, adfFixtures } from './adf.fixtures.ts';
import { adfToMarkdown } from './adf.ts';

const doc = (...content: unknown[]) => ({ version: 1, type: 'doc', content });
const text = (value: string, ...marks: unknown[]) => ({ type: 'text', text: value, marks });

describe('ADF to Markdown, one fixture per node and mark type', () => {
  it.each(adfFixtures.map((fixture) => [fixture.name, fixture] as const))('%s', (_name, fixture) => {
    const result = adfToMarkdown(fixture.adf);
    expect(result.markdown).toBe(fixture.markdown);
    expect(result.losses).toEqual(fixture.losses ?? []);
  });

  it('gives the same text for the same document, and does not change its input', () => {
    for (const fixture of adfFixtures) {
      const before = JSON.stringify(fixture.adf);
      expect(adfToMarkdown(fixture.adf)).toEqual(adfToMarkdown(JSON.parse(before)));
      expect(JSON.stringify(fixture.adf)).toBe(before);
    }
  });

  it('reads the JSON text of a document as the document', () => {
    const fixture = adfFixtures[0];
    expect(adfToMarkdown(JSON.stringify(fixture?.adf)).markdown).toBe(fixture?.markdown);
  });
});

describe('addresses in plain text', () => {
  it.each(adfAddressCases.map((fixture) => [fixture.name, fixture] as const))('%s', (_name, fixture) => {
    const result = adfToMarkdown(fixture.adf);
    expect(result.markdown).toBe(fixture.markdown);
    expect(result.losses).toEqual([]);
  });

  it('never leaves a backslash of the escaping in a link target', () => {
    for (const fixture of adfAddressCases) {
      for (const target of adfToMarkdown(fixture.adf).markdown.matchAll(/\]\(([^\s]*?)\)(?=[^\w]|$)/g)) {
        expect(target[1], fixture.name).not.toMatch(/\\[_*~[\]<>`]/);
      }
    }
  });

  it('keeps an address that could end or open something inside it from doing either', () => {
    const run = (value: string) => adfToMarkdown(doc({ type: 'paragraph', content: [text(value)] })).markdown;
    // The text of the link is escaped, the target has no raw `<`, `>`, space or unbalanced parenthesis.
    expect(run('https://e.test/a<b')).toBe('[https://e.test/a](https://e.test/a)\\<b');
    expect(run('https://e.test/a)b')).toBe('[https://e.test/a)b](https://e.test/a\\)b)');
    expect(run('https://e.test/a>b')).toBe('[https://e.test/a\\>b](https://e.test/a%3Eb)');
    expect(run('https://e.test/"x"')).toBe('[https://e.test/"x](https://e.test/%22x)"');
    expect(run('javascript:alert(1)//https://e.test')).toBe('javascript:alert(1)//[https://e.test](https://e.test/)');
  });

  it('does not make a link of an address it cannot read', () => {
    for (const value of ['https://', 'http://.', 'https:// x.test', 'www.', 'www. x.test', 'ftp://x.test/a_b']) {
      expect(adfToMarkdown(doc({ type: 'paragraph', content: [text(value)] })).markdown).not.toContain('](');
    }
  });
});

describe('what is not a document, or is a hostile one', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty doc', { type: 'doc', content: [] }],
    ['a doc with no content', { type: 'doc' }],
  ])('%s is empty text and says nothing was lost', (_name, input) => {
    expect(adfToMarkdown(input)).toEqual({ markdown: '', losses: [] });
  });

  it.each([
    ['a number', 42],
    ['an array', [{ type: 'doc' }]],
    ['plain text', 'just words'],
    ['an object that is not a doc', { type: 'paragraph', content: [] }],
    ['an object with no type', { content: [] }],
  ])('%s is empty text and a loss, never an error', (_name, input) => {
    expect(adfToMarkdown(input)).toEqual({ markdown: '', losses: ['not an ADF document'] });
  });

  it('skips what is not a node and reads wrong attributes as absent', () => {
    const result = adfToMarkdown({
      type: 'doc',
      content: [
        null,
        42,
        'text',
        { type: 'heading', attrs: { level: 'two' }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'heading', attrs: { level: 99 }, content: [{ type: 'text', text: 'Deep' }] },
        { type: 'orderedList', attrs: { order: -3 }, content: [{ type: 'listItem', content: 'nope' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 7 },
            { type: 'text', text: 'ok', marks: 'x' },
          ],
        },
        { type: 'mention', attrs: { text: { not: 'a string' } } },
      ],
    });
    expect(result.markdown).toBe('# Title\n\n###### Deep\n\n1.\n\nok\n\n@unknown');
  });

  it('writes a document nested too deep flat, and never overflows the stack', () => {
    const nested = (levels: number) => {
      let node: unknown = { type: 'paragraph', content: [{ type: 'text', text: 'bottom' }] };
      for (let level = 0; level < levels; level += 1) node = { type: 'blockquote', content: [node] };
      return doc(node);
    };
    const result = adfToMarkdown(nested(300));
    expect(result.markdown).toContain('bottom');
    expect(result.losses).toContain('nesting too deep, written without the deeper levels');
    expect(() => adfToMarkdown(nested(50_000))).not.toThrow();
  });

  it('makes no raw HTML, entity, image or unsafe link out of any text', () => {
    const hostile = [
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>',
      '<!-- comment -->',
      '&lt;b&gt; &#x3C;i&#x3E; &copy;',
      '![x](javascript:alert(1))',
      '[x](javascript:alert(1))',
      '<javascript:alert(1)>',
      'x\u0000y\u0007z',
    ];
    const { markdown } = adfToMarkdown(
      doc({ type: 'paragraph', content: hostile.flatMap((value) => [text(value), { type: 'hardBreak' }]) }),
    );
    // Every `<`, `&`, `[` and `!` that is not part of the text is escaped: none starts anything.
    expect(markdown).not.toMatch(/(^|[^\\])[<&]/);
    expect(markdown).not.toMatch(/(^|[^\\])\[/);
    expect(markdown).not.toMatch(/(^|[^\\])\]\(/);
    expect(markdown).not.toContain('\u0000');
    expect(markdown).not.toContain('\u0007');
  });

  it('keeps only http, https and mailto links, whatever the case or the spaces', () => {
    const link = (href: unknown) =>
      adfToMarkdown(doc({ type: 'paragraph', content: [text('x', { type: 'link', attrs: { href } })] })).markdown;
    expect(link('HTTP://Example.com/a b')).toBe('[x](http://example.com/a%20b)');
    expect(link('  https://example.com  ')).toBe('[x](https://example.com/)');
    expect(link('mailto:a@example.com')).toBe('[x](mailto:a@example.com)');
    for (const unsafe of [
      'javascript:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      'file:///x',
      'ftp://x.test',
      '//evil.test',
      'x',
      '',
      null,
      5,
    ]) {
      expect(link(unsafe)).toBe('x');
    }
  });

  it('cannot break out of a link with the parentheses, brackets or angle brackets of its address', () => {
    const { markdown } = adfToMarkdown(
      doc({
        type: 'paragraph',
        content: [text('x', { type: 'link', attrs: { href: 'https://e.test/a)(b>c<d\\e]f[g' } })],
      }),
    );
    expect(markdown).toBe('[x](https://e.test/a%29%28b%3Ec%3Cd/e]f[g)');
  });
});

describe('the losses', () => {
  it('names each loss once, in the order it was met', () => {
    const result = adfToMarkdown(
      doc(
        {
          type: 'paragraph',
          content: [
            text('a', { type: 'underline' }),
            text('b', { type: 'underline' }),
            text('c', { type: 'subsup', attrs: { type: 'sup' } }),
          ],
        },
        { type: 'mystery', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'd' }] }] },
        { type: 'mystery', content: [] },
      ),
    );
    expect(result.losses).toEqual(['mark "underline" dropped', 'mark "subsup" dropped', 'node "mystery" read as text']);
    expect(result.markdown).toBe('abc\n\nd');
  });

  it('says nothing about a document that lost nothing', () => {
    for (const fixture of adfFixtures.filter((candidate) => candidate.losses === undefined)) {
      expect(adfToMarkdown(fixture.adf).losses).toEqual([]);
    }
  });
});

describe('code in a table cell, which holds one line', () => {
  const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  const link = `[@Ann](mention:${id})`;
  const cell = (...content: unknown[]) =>
    adfToMarkdown(doc({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content }] }] }));
  const block = (value: string) => ({ type: 'codeBlock', content: [text(value)] });
  const rows = (markdown: string) => markdown.split('\n').slice(2);

  it('writes a code block as a code span that no run of backticks in it can end', () => {
    const result = cell(block(`a \`\`\` ${link}\nb`));
    expect(parseMentions(result.markdown)).toEqual([]);
    expect(rows(result.markdown)).toEqual([`| \`\`\`\`a \`\`\` ${link} b\`\`\`\` |`]);
    expect(result.losses).toEqual(['code block in a table cell written as inline code']);
  });

  it('keeps a backslash before a pipe in code from splitting the cell', () => {
    for (const content of [
      block(`x\\| ${link}`),
      { type: 'paragraph', content: [text(`x\\| ${link}`, { type: 'code' })] },
    ]) {
      const result = cell(content);
      // Three backslashes: the pipe stays inside the cell for every table parser.
      expect(rows(result.markdown)).toEqual([`| \`x\\\\\\| ${link}\` |`]);
      expect(result.losses).toContain('backslash added before a pipe in a table cell');
    }
  });
});

describe('a backtick in the target of a link', () => {
  const code = '[@Ann](mention:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b)';
  const after = (first: unknown) =>
    adfToMarkdown(doc({ type: 'paragraph', content: [first, text(' '), text(code, { type: 'code' })] })).markdown;

  it.each([
    ['a link mark', text('a', { type: 'link', attrs: { href: 'https://ok.test/?q=`' } })],
    ['a card', { type: 'inlineCard', attrs: { url: 'https://ok.test/?q=`' } }],
    ['an address in the text', text('https://ok.test/?q=`x')],
  ])('does not open a code span with the one after it: %s', (_name, first) => {
    const markdown = after(first);
    expect(parseMentions(markdown)).toEqual([]);
    expect(markdown).toContain('?q=%60');
  });
});

describe('Markdown that has to be valid whatever the text', () => {
  const paragraph = (...content: unknown[]) => adfToMarkdown(doc({ type: 'paragraph', content })).markdown;

  it('keeps emphasis marks tight to the words and leaves the spaces outside', () => {
    expect(paragraph(text(' spaced ', { type: 'strong' }), text('x'))).toBe('**spaced** x');
    expect(paragraph(text('   ', { type: 'strong' }), text('x'))).toBe('x');
  });

  it('merges neighbouring text with the same marks, and keeps different marks apart', () => {
    expect(paragraph(text('a', { type: 'strong' }), text('b', { type: 'strong' }))).toBe('**ab**');
    expect(paragraph(text('a', { type: 'strong' }), text('b', { type: 'em' }))).toBe('**a**_b_');
  });

  it('nests neighbours that share bold, italic or strike into one span, and prints no run of asterisks', () => {
    const strong = { type: 'strong' };
    const em = { type: 'em' };
    const code = { type: 'code' };
    const strike = { type: 'strike' };
    // Bold, then bold and italic: one `**` span with the italic inside (the reviewed case).
    expect(paragraph(text('Hello', strong), text('World', strong, em))).toBe('**Hello*World***');
    expect(paragraph(text('World', strong, em), text('Hello', strong))).toBe('***World*Hello**');
    expect(paragraph(text('a ', strong), text('b', strong, em), text(' c', strong))).toBe('**a *b* c**');
    expect(paragraph(text('a', strong, code), text('b', strong))).toBe('**`a`b**');
    expect(paragraph(text('a', strong), text('b', strong, code))).toBe('**a`b`**');
    expect(paragraph(text('a', strike), text('b', strike, em), text('c', strike))).toBe('~~a*b*c~~');
    expect(paragraph(text('a', em), text('b', em, code))).toBe('*a`b`*');
    // A mark of the pieces between is kept apart, never glued to a neighbour that is not bold.
    expect(paragraph(text('a', strong), text('b', strong, em), text('c', strike))).toBe('**a*b***~~c~~');
    const literal = (markdown: string) => markdown.replace(/\\[\\`*_[\]<>~&]/g, '');
    for (const markdown of [
      paragraph(text('Hello', strong), text('World', strong, em)),
      paragraph(text('a', strong, code), text('b', strong)),
    ]) {
      expect(literal(markdown)).not.toMatch(/\*\*\*\*/);
    }
  });

  it('renders the members of a dropped span next to what is really there, so no inner mark is left as an asterisk', () => {
    const strong = { type: 'strong' };
    const em = { type: 'em' };
    expect(paragraph(text('a.', strong), text('b.', strong, em), text('c'))).toBe('a.b.c');
    expect(paragraph(text('a.', strong), text('b.', strong, em), text(' c'))).toBe('**a.*b.*** c');
    expect(paragraph(text('x', strong), text('y', strong, em), text('z'))).toBe('x*y*z');
  });

  it('writes a paragraph of many dropped spans in about the time of as many short ones', () => {
    const strong = { type: 'strong' };
    // Each group is a span that does not work (a letter follows its closing mark), so each one is dropped.
    const group = [text('a.', strong), text('b.', strong, { type: 'em' }), text('c')];
    const content = Array.from({ length: 24_000 }, () => group).flat();
    const started = performance.now();
    expect(adfToMarkdown(doc({ type: 'paragraph', content })).markdown).toBe('a.b.c'.repeat(24_000));
    // 72,000 pieces take about 10 s when each dropped span copies the run.
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it('drops the emphasis of a line, and says so, when a mark would show as text', () => {
    const paragraphOf = (...content: unknown[]) => adfToMarkdown(doc({ type: 'paragraph', content }));
    // The bold mark counted on the italic one after it, which is dropped: `**?**x.` would show the asterisks.
    const lost = paragraphOf(text('?', { type: 'strong' }), text('x.', { type: 'em' }), text('1'));
    expect(lost).toEqual({ markdown: '?x.1', losses: ['emphasis dropped next to a letter and a punctuation mark'] });
    // Two code spans that meet would run their backticks into one; with the italic gone they are one span.
    expect(paragraph(text('a', { type: 'code' }), text(':', { type: 'code' }, { type: 'em' }), text('b'))).toBe(
      '`a:`b',
    );
  });

  it('keeps the `!` before a link, which would otherwise make it an image', () => {
    expect(paragraph(text('Done!https://x.test/a'))).toBe('Done\\![https://x.test/a](https://x.test/a)');
    expect(paragraph(text('Done!'), text('here', { type: 'link', attrs: { href: 'https://x.test/' } }))).toBe(
      'Done\\![here](https://x.test/)',
    );
  });

  it('reads a long run of broken addresses, of `!` before links and of spaces in a cell once', () => {
    const timed = (make: () => void, limit: number) => {
      const started = performance.now();
      make();
      expect(performance.now() - started).toBeLessThan(limit);
    };
    // 9 s while the run was scanned again from each address.
    timed(() => paragraph(text('www.a['.repeat(16_000))), 1000);
    // 9 s while each `!` copied the line.
    const link = text('b', { type: 'link', attrs: { href: 'https://x.test/' } });
    // Not through `paragraph`: that many arguments overflow the stack.
    const content = Array.from({ length: 64_000 }, () => [text('a!'), link]).flat();
    timed(() => adfToMarkdown(doc({ type: 'paragraph', content })), 2500);
    // 9 s while the spaces were read again from each of them.
    const cell = { type: 'tableCell', content: [{ type: 'paragraph', content: [text(`a${' '.repeat(96_000)}b`)] }] };
    timed(() => adfToMarkdown(doc({ type: 'table', content: [{ type: 'tableRow', content: [cell] }] })), 1000);
  });

  it('breaks every address of a run that is none, and still links an e-mail address in it', () => {
    expect(paragraph(text('www.a[www.b[https://c[j_d@x.test'))).toBe(
      'www\\.a\\[www\\.b\\[https\\://c\\[[j\\_d@x.test](mailto:j_d@x.test)',
    );
  });

  it('writes a `www.` address whose host starts with a letter that is not ASCII as a link', () => {
    expect(paragraph(text('www.łódź.pl/a_b'))).toBe('[www.łódź.pl/a\\_b](https://www.xn--d-uga0v4h.pl/a_b)');
  });

  it('keeps an attachment note apart from the words, so the emphasis of the line stays', () => {
    const note = { type: 'mediaInline', attrs: { type: 'file' } };
    const result = adfToMarkdown(
      doc({ type: 'paragraph', content: [text('bold', { type: 'strong' }), text(' a'), note, note, text('b')] }),
    );
    expect(result).toEqual({
      markdown: '**bold** a _Attachment not imported_ _Attachment not imported_ b',
      losses: ['attachment not imported'],
    });
  });

  it('keeps bold and italic that end or start with a tilde next to a letter or an emoji', () => {
    expect(paragraph(text('about ~', { type: 'strong' }), text('🎉'))).toBe('**about \\~**🎉');
    expect(paragraph(text('about ~', { type: 'em' }), text('x'))).toBe('*about \\~*x');
  });

  it('keeps the renderer from linking an address it cannot write as a link', () => {
    expect(paragraph(text('www.x.test[:'))).toBe('www\\.x.test\\[:');
  });

  it('reads a long run of address characters in about the time of a short one', () => {
    const started = performance.now();
    for (const unit of ['a', 'a.', 'a-', 'a_', 'a+', 'a.a-_', '0.']) {
      const markdown = paragraph(text(unit.repeat(Math.ceil(100_000 / unit.length))));
      expect(markdown.replace(/\\/g, '')).toContain(unit);
    }
    // 100,000 characters took seconds with the quadratic scan, and a few milliseconds each without it.
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('still finds an address that follows a long run, and one that is glued to nothing', () => {
    expect(paragraph(text(`${'a.'.repeat(1000)} mail_me@x.test`))).toContain(
      '[mail\\_me@x.test](mailto:mail_me@x.test)',
    );
    expect(paragraph(text('(mail_me@x.test)'))).toBe('([mail\\_me@x.test](mailto:mail_me@x.test))');
  });

  it('drops the line breaks at the end of a code block, and reads a long run of empty lines once', () => {
    const empty = '\n'.repeat(100_000);
    const started = performance.now();
    const { markdown } = adfToMarkdown(doc({ type: 'codeBlock', content: [text(`${empty}x\n\n`)] }));
    // 5 s while the run was read again from each of its line breaks.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(markdown).toBe(`\`\`\`\n${empty}x\n\`\`\``);
  });

  it('writes a code block of 200,000 fence lines, with a fence longer than the longest of them', () => {
    const code = `${'```\n'.repeat(100_000)}  \`\`\`\`\`\n${'```\n'.repeat(100_000)}x`;
    const { markdown } = adfToMarkdown(doc({ type: 'codeBlock', content: [text(code)] }));
    expect(markdown).toBe(`\`\`\`\`\`\`\n${code}\n\`\`\`\`\`\``);
  });

  // The next three are each 200,000 of something: passed to a function as arguments, that many overflow the stack.
  it('writes inline code with 200,000 runs of backticks, with a fence longer than the longest of them', () => {
    const code = `${'`a'.repeat(100_000)}\`\`${'a`'.repeat(100_000)}`;
    expect(paragraph(text(code, { type: 'code' }))).toBe(`\`\`\` ${code} \`\`\``);
  });

  it('writes a table of 200,000 rows, as wide as its widest row', () => {
    const cell = (value: string) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [text(value)] }] });
    const row = (...content: unknown[]) => ({ type: 'tableRow', content });
    // Empty cells: the text of each would be most of the test's time, and the count of rows is what is tested.
    const rows = Array.from({ length: 200_000 }, () => row({ type: 'tableCell' }));
    rows[100_000] = row(cell('b'), cell('c'));
    const lines = adfToMarkdown(doc({ type: 'table', content: rows })).markdown.split('\n');
    expect(lines).toHaveLength(200_002);
    expect([lines[0], lines[1], lines[2], lines[100_002]]).toEqual(['| | |', '| --- | --- |', '| | |', '| b | c |']);
    // About 2.5 s on a CI runner: the default of 5 s leaves too little room on a loaded one.
  }, 20_000);

  it('reads a node it does not know that holds 200,000 blocks', () => {
    // Rules, the cheapest block there is: the count is what is tested.
    const content = Array.from({ length: 200_000 }, () => ({ type: 'rule' }));
    expect(adfToMarkdown(doc({ type: 'mystery', content }))).toEqual({
      markdown: Array.from({ length: 200_000 }, () => '---').join('\n\n'),
      losses: ['node "mystery" read as text'],
    });
  });

  it('writes the items of task lists nested 20,000 deep, all of them', () => {
    const item = { type: 'taskItem', content: [text('a')] };
    let list: unknown = { type: 'taskList', content: [item] };
    for (let level = 0; level < 20_000; level += 1) list = { type: 'taskList', content: [item, list] };
    const result = adfToMarkdown(doc(list));
    expect(result.markdown.startsWith('- [ ] a\n  - [ ] a\n    - [ ] a\n')).toBe(true);
    expect(result.markdown.match(/- \[ \] a$/gm)).toHaveLength(20_001);
    expect(result.losses).toEqual(['nesting too deep, written without the deeper levels']);
  });

  const date = { type: 'date', attrs: { timestamp: '1700000000000' } };
  const rich = [
    text('bold', { type: 'strong' }),
    text(' '),
    text('site', { type: 'link', attrs: { href: 'https://e.test/x' } }),
    text(' '),
    date,
    { type: 'hardBreak' },
    text('next'),
  ];

  // 41 is the first level past the limit, 441 the first whose text was gone.
  it.each([41, 441, 2000])('keeps checkboxes, marks, links, dates and breaks in task lists %i deep', (levels) => {
    let list: unknown = {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { state: 'DONE' }, content: rich },
        { type: 'taskItem', content: [text('last')] },
      ],
    };
    for (let level = 1; level < levels; level += 1)
      list = { type: 'taskList', content: [{ type: 'taskItem', content: [text('a')] }, list] };
    const lines = adfToMarkdown(doc(list))
      .markdown.split('\n')
      .map((line) => line.trimStart());
    expect(lines.slice(-3)).toEqual(['- [x] **bold** [site](https://e.test/x) 2023-11-14\\', 'next', '- [ ] last']);
    expect(lines.filter((line) => line === '- [ ] a')).toHaveLength(levels - 1);
  });

  it('keeps the blocks and their formatting under quotes and inline nodes nested 1,000 deep', () => {
    let block: unknown = {
      type: 'expand',
      attrs: { title: 'more' },
      content: [
        { type: 'paragraph', content: rich },
        { type: 'codeBlock', content: [text('x = 1\ny = 2')] },
      ],
    };
    let inline: unknown = { type: 'mystery', content: rich };
    for (let level = 0; level < 1000; level += 1) {
      block = { type: 'blockquote', content: [block] };
      inline = { type: 'mystery', content: [inline] };
    }
    const { markdown } = adfToMarkdown(doc(block, { type: 'paragraph', content: [inline] }));
    const lines = markdown.split('\n').map((line) => line.replace(/^(?:> ?)+/, ''));
    expect(lines.filter((line) => line !== '')).toEqual([
      '**more**',
      '**bold** [site](https://e.test/x) 2023-11-14\\',
      'next',
      '```',
      'x = 1',
      'y = 2',
      '```',
      '**bold** [site](https://e.test/x) 2023-11-14\\',
      'next',
    ]);
  });

  // 41 is the first level past the limit, 441 the first whose text was gone.
  it.each([41, 441, 20_000])('keeps marks, links, dates and breaks in inline nodes %i deep', (levels) => {
    let node: unknown = { type: 'mystery', content: rich };
    for (let level = 1; level < levels; level += 1) node = { type: 'mystery', content: [node] };
    const { markdown, losses } = adfToMarkdown(doc({ type: 'paragraph', content: [node] }));
    expect(markdown).toBe('**bold** [site](https://e.test/x) 2023-11-14\\\nnext');
    expect(losses).toEqual(['node "mystery" read as text']);
  });

  it('reads 100,000 underscores before an e-mail address once', () => {
    const address = `${'_'.repeat(100_000)}a@x.test`;
    const started = performance.now();
    const markdown = paragraph(text(address));
    // 5 s while the end of the address was looked for again from each underscore.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(markdown).toBe(`[${'\\_'.repeat(100_000)}a@x.test](mailto:${address})`);
  });

  it('reads 80,000 marks of one kind after 80,000 of another once', () => {
    const marks = ['em', 'strong'].flatMap((type) => Array.from({ length: 80_000 }, () => ({ type })));
    const started = performance.now();
    const markdown = paragraph(text('a'), { type: 'text', text: 'b', marks });
    // 4 s while each mark was looked for among all those before it.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(markdown).toBe(paragraph(text('a'), text('b', { type: 'em' }, { type: 'strong' })));
  });

  it('does not start a code block with leading spaces, and does not start a list or heading by itself', () => {
    expect(paragraph(text('      indented'))).toBe('indented');
    expect(paragraph(text('first'), { type: 'hardBreak' }, text('- second'))).toBe('first\\\n\\- second');
    expect(paragraph(text('2024. a year'))).toBe('2024\\. a year');
  });

  const wordCell = (value: string, attrs?: unknown) => ({
    type: 'tableCell',
    attrs,
    content: [{ type: 'paragraph', content: [text(value)] }],
  });
  const tableRow = (...content: unknown[]) => ({ type: 'tableRow', content });

  it.each([
    ['wide colspans', Array.from({ length: 100 }, (_, index) => wordCell(`h${index}`, { colspan: 50 }))],
    ['many cells in one row', Array.from({ length: 2000 }, (_, index) => wordCell(`h${index}`))],
  ])('does not pad a table of %s to many times its size, and keeps its words', (_name, first) => {
    const rest = Array.from({ length: 500 }, (_, index) => tableRow(wordCell(`r${index}`)));
    const input = doc({ type: 'table', content: [tableRow(...first), ...rest] });
    const { markdown, losses } = adfToMarkdown(input);
    expect(markdown.length).toBeLessThan(JSON.stringify(input).length);
    expect(markdown.split('\n\n')).toEqual([
      ...first.map((_, index) => `h${index}`),
      ...rest.map((_, index) => `r${index}`),
    ]);
    expect(losses).toEqual(['table with too many empty cells, written without its rows and columns']);
  });

  it('keeps a small table with many empty cells as a table', () => {
    const rows = Array.from({ length: 39 }, () => tableRow(wordCell('a')));
    const input = doc({ type: 'table', content: [tableRow(wordCell('w', { colspan: 25 })), ...rows] });
    const { markdown, losses } = adfToMarkdown(input);
    expect(markdown.split('\n')).toHaveLength(42);
    expect(losses).toEqual(['merged table cells split']);
  });

  const tableOfRows = (...rows: unknown[]) => ({ type: 'table', content: rows });
  const holding = (...content: unknown[]) => ({ type: 'tableCell', content });

  it('writes a table inside a cell as the words of its cells, with no pipes of its own', () => {
    const inner = tableOfRows(tableRow(wordCell('a|b'), wordCell('c')));
    const list = { type: 'bulletList', content: [{ type: 'listItem', content: [inner] }] };
    expect(adfToMarkdown(doc(tableOfRows(tableRow(holding(inner), holding(list)))))).toEqual({
      markdown: '| | |\n| --- | --- |\n| a\\|b c | - a\\|b c |',
      losses: ['table inside a table cell, written without its rows and columns'],
    });
  });

  it('does not multiply the cells of tables nested in one another', () => {
    const sparse = tableOfRows(
      tableRow(...Array.from({ length: 20 }, (_, index) => wordCell(`w${index}`, { colspan: 50 }))),
    );
    let table = tableOfRows(tableRow(holding(...Array.from({ length: 20 }, () => sparse))));
    for (let level = 0; level < 18; level += 1) table = tableOfRows(tableRow(holding(table)));
    const input = doc(table);
    const { markdown } = adfToMarkdown(input);
    expect(markdown.length).toBeLessThan(JSON.stringify(input).length);
    expect(markdown.match(/w19/g)).toHaveLength(20);
  });

  it('keeps a table of one line per row whatever the cell holds', () => {
    const { markdown } = adfToMarkdown(
      doc({
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [text('h')] }] }],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                content: [
                  {
                    type: 'bulletList',
                    content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('a|b')] }] }],
                  },
                  { type: 'codeBlock', content: [text('x\ny')] },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(markdown.split('\n')).toHaveLength(3);
    expect(markdown).toContain('a\\|b');
  });
});

describe('a broken document', () => {
  const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] });

  it.each([{}, { type: 'text', text: 'lost' }, 7, 'words', true])('never throws on a content of %j', (content) => {
    for (const node of [{ type: 'blockquote' }, { type: 'mystery' }, { type: 'caption' }, { type: 'paragraph' }]) {
      expect(adfToMarkdown(doc({ ...node, content }, paragraph('kept')))).toMatchObject({ markdown: 'kept' });
    }
    expect(adfToMarkdown({ version: 1, type: 'doc', content }).markdown).toBe('');
  });

  // Inside a line, the paragraphs of a node this file does not know have nothing of their own between them.
  it.each([0, 41, 441])('keeps the words of separate paragraphs apart, %i unknown nodes deep', (levels) => {
    let node: unknown = { type: 'mystery', content: [paragraph('foo'), paragraph('bar')] };
    for (let level = 0; level < levels; level += 1) node = { type: 'mystery', content: [node] };
    expect(adfToMarkdown(doc({ type: 'paragraph', content: [text('a '), node, text('z')] })).markdown).toBe(
      'a \\\nfoo\\\nbar\\\nz',
    );
    // Each in a wrapper of its own, so that none of them has a neighbour where it is.
    const wrapped = (value: string) => ({ type: 'mystery', content: [paragraph(value)] });
    expect(adfToMarkdown(doc({ type: 'paragraph', content: [wrapped('foo'), wrapped('bar')] })).markdown).toBe(
      'foo\\\nbar',
    );
  });

  it('keeps them apart in a paragraph, a heading and a code block', () => {
    const two = [paragraph('foo'), paragraph('bar')];
    expect(adfToMarkdown(doc({ type: 'paragraph', content: two })).markdown).toBe('foo\\\nbar');
    expect(adfToMarkdown(doc({ type: 'heading', content: two })).markdown).toBe('# foo bar');
    expect(adfToMarkdown(doc({ type: 'codeBlock', content: two })).markdown).toBe('```\nfoo\nbar\n```');
  });

  it('keeps the lines of a code block apart, however they are wrapped', () => {
    const code = (...content: unknown[]) => adfToMarkdown(doc({ type: 'codeBlock', content })).markdown;
    const wrapped = (value: string) => ({ type: 'mystery', content: [paragraph(value)] });
    expect(code(text('a'), wrapped('b'), text('c'))).toBe('```\na\nb\nc\n```');
    expect(code(wrapped('a'), wrapped('b'))).toBe('```\na\nb\n```');
    expect(code(text('a'), { type: 'hardBreak' }, text('b'))).toBe('```\na\nb\n```');
    expect(code({ type: 'mystery', content: [text('a'), { type: 'hardBreak' }, text('b')] })).toBe('```\na\nb\n```');
  });
});
