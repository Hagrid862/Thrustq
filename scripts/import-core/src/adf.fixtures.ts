// Hand-made ADF in the shape Jira Cloud returns (REST v3 `description` and comment `body`), one per node or mark type,
// and what the converter must make of it. Nothing here was fetched from Jira; the tests never call it.

export interface AdfFixture {
  readonly name: string;
  readonly adf: unknown;
  readonly markdown: string;
  /** What the safe Markdown renderer shows of `markdown` as text (whitespace folded): the words, not the syntax. */
  readonly visible: string;
  /** What the converter says it lost; empty or missing when nothing. */
  readonly losses?: readonly string[];
}

const doc = (...content: unknown[]) => ({ version: 1, type: 'doc', content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: unknown[]) =>
  marks.length > 0 ? { type: 'text', text, marks } : { type: 'text', text };
const mark = (type: string, attrs?: Record<string, unknown>) => (attrs ? { type, attrs } : { type });
const li = (...content: unknown[]) => ({ type: 'listItem', content });
const cell = (type: 'tableCell' | 'tableHeader', ...content: unknown[]) => ({
  type,
  attrs: { colwidth: [120] },
  content,
});
const row = (...content: unknown[]) => ({ type: 'tableRow', content });

export const adfFixtures: readonly AdfFixture[] = [
  {
    name: 'paragraphs, and an empty paragraph that says nothing',
    adf: doc(p(t('First paragraph.')), p(), p(t('Second '), t('paragraph.'))),
    markdown: 'First paragraph.\n\nSecond paragraph.',
    visible: 'First paragraph. Second paragraph.',
  },
  {
    name: 'headings, every level',
    adf: doc(
      ...[1, 2, 3, 4, 5, 6].map((level) => ({
        type: 'heading',
        attrs: { level },
        content: [t(`Level ${level}`)],
      })),
    ),
    markdown: ['# Level 1', '## Level 2', '### Level 3', '#### Level 4', '##### Level 5', '###### Level 6'].join(
      '\n\n',
    ),
    visible: 'Level 1 Level 2 Level 3 Level 4 Level 5 Level 6',
  },
  {
    name: 'bold, italic, strike and inline code, in any order, with the space outside the marks',
    adf: doc(
      p(
        t('Some '),
        t('bold ', mark('strong')),
        t('and italic', mark('em')),
        t(', '),
        t('gone', mark('strike')),
        t(', '),
        t('everything', mark('strike'), mark('em'), mark('strong')),
        t(' and '),
        t('code()', mark('code')),
        t('.'),
      ),
    ),
    markdown: 'Some **bold** *and italic*, ~~gone~~, ~~***everything***~~ and `code()`.',
    visible: 'Some bold and italic, gone, everything and code().',
  },
  {
    name: 'emphasis the renderer could not open or close next to a letter is dropped, and said so',
    adf: doc(
      p(t('x'), t('(a)', mark('strong')), t('y'), { type: 'hardBreak' }, t('Note.', mark('strong')), t('next')),
      p(
        t('x '),
        t('(a)', mark('strong')),
        t(' y'),
        { type: 'hardBreak' },
        t('(', mark('em')),
        t('Note.', mark('strong')),
        t(')'),
      ),
    ),
    markdown: 'x(a)y\\\nNote.next\n\nx **(a)** y\\\n_(_**Note.**)',
    losses: ['emphasis dropped next to a letter and a punctuation mark'],
    visible: 'x(a)y Note.next x (a) y (Note.)',
  },
  {
    name: 'a code mark keeps its text as it is, with a fence longer than the backticks inside',
    adf: doc(p(t('Run '), t('echo `date` *now*', mark('code')), t(' or '), t('``', mark('code')))),
    markdown: 'Run ``echo `date` *now*`` or ``` `` ```',
    visible: 'Run echo `date` *now* or ``',
  },
  {
    name: 'links, and a link around a mark',
    adf: doc(
      p(
        t('See '),
        t('the docs', mark('link', { href: 'https://example.com/docs?a=1&b=(2)' })),
        t(' or '),
        t('mail us', mark('strong'), mark('link', { href: 'mailto:team@example.com' })),
        t('.'),
      ),
    ),
    markdown: 'See [the docs](https://example.com/docs?a=1&b=%282%29) or [**mail us**](mailto:team@example.com).',
    visible: 'See the docs or mail us.',
  },
  {
    name: 'links that are not http, https or mailto lose the link and keep the text',
    adf: doc(
      p(
        t('click', mark('link', { href: 'javascript:alert(1)' })),
        t(' '),
        t('here', mark('link', { href: ' JaVaScRiPt:alert(1)' })),
        t(' '),
        t('data', mark('link', { href: 'data:text/html;base64,PHNjcmlwdD4=' })),
        t(' '),
        t('file', mark('link', { href: 'file:///etc/passwd' })),
        t(' '),
        t('relative', mark('link', { href: '/browse/PROJ-1' })),
      ),
    ),
    markdown: 'click here data file relative',
    losses: ['link dropped (not an http, https or mailto address)'],
    visible: 'click here data file relative',
  },
  {
    name: 'bullet list, nested, with a paragraph after it',
    adf: doc(
      {
        type: 'bulletList',
        content: [
          li(p(t('one'))),
          li(p(t('two')), {
            type: 'bulletList',
            content: [li(p(t('two a'))), li(p(t('two b')), { type: 'orderedList', content: [li(p(t('deep')))] })],
          }),
          li(p(t('three'))),
        ],
      },
      p(t('After the list.')),
    ),
    markdown: '- one\n- two\n  - two a\n  - two b\n    1. deep\n- three\n\nAfter the list.',
    visible: 'one two two a two b deep three After the list.',
  },
  {
    name: 'ordered list with its own start, and an item of two paragraphs',
    adf: doc({
      type: 'orderedList',
      attrs: { order: 4 },
      content: [li(p(t('four')), p(t('more of four'))), li(p(t('five')))],
    }),
    markdown: '4. four\n\n   more of four\n5. five',
    visible: 'four more of four five',
  },
  {
    name: 'task list: open and done items',
    adf: doc({
      type: 'taskList',
      attrs: { localId: 'a1' },
      content: [
        { type: 'taskItem', attrs: { localId: 'b1', state: 'TODO' }, content: [t('write the fixture')] },
        {
          type: 'taskItem',
          attrs: { localId: 'b2', state: 'DONE' },
          content: [t('read the issue ', mark('strong')), t('twice')],
        },
      ],
    }),
    markdown: '- [ ] write the fixture\n- [x] **read the issue** twice',
    visible: 'write the fixture read the issue twice',
  },
  {
    name: 'decision list is a bullet list',
    adf: doc({
      type: 'decisionList',
      attrs: { localId: 'd1' },
      content: [{ type: 'decisionItem', attrs: { localId: 'd2', state: 'DECIDED' }, content: [t('Ship on Friday')] }],
    }),
    markdown: '- Ship on Friday',
    visible: 'Ship on Friday',
  },
  {
    name: 'code block with a language, and one without that holds a fence',
    adf: doc(
      { type: 'codeBlock', attrs: { language: 'typescript' }, content: [t('const a = 1;\nconsole.log(a);\n')] },
      { type: 'codeBlock', content: [t('```\nnot the end\n```')] },
      { type: 'codeBlock', attrs: { language: '"><img src=x onerror=alert(1)>' }, content: [t('x')] },
    ),
    markdown: '```typescript\nconst a = 1;\nconsole.log(a);\n```\n\n````\n```\nnot the end\n```\n````\n\n```\nx\n```',
    visible: 'const a = 1; console.log(a); ``` not the end ``` x',
  },
  {
    name: 'blockquote with two paragraphs and a list',
    adf: doc({
      type: 'blockquote',
      content: [
        p(t('Quoted '), t('text', mark('em'))),
        p(t('Second line')),
        { type: 'bulletList', content: [li(p(t('item')))] },
      ],
    }),
    markdown: '> Quoted *text*\n>\n> Second line\n>\n> - item',
    visible: 'Quoted text Second line item',
  },
  {
    name: 'rule',
    adf: doc(p(t('above')), { type: 'rule' }, p(t('below'))),
    markdown: 'above\n\n---\n\nbelow',
    visible: 'above below',
  },
  {
    name: 'list item that starts with a rule, in a nested list',
    adf: doc({
      type: 'bulletList',
      content: [li(p(t('outer')), { type: 'bulletList', content: [li({ type: 'rule' }, p(t('after the rule')))] })],
    }),
    // Not `- ---`, which is a rule by itself and leaves no item.
    markdown: '- outer\n  - ***\n\n    after the rule',
    visible: 'outer after the rule',
  },
  {
    name: 'panel is a quote and says so',
    adf: doc({ type: 'panel', attrs: { panelType: 'warning' }, content: [p(t('Careful with the migration.'))] }),
    markdown: '> Careful with the migration.',
    losses: ['panel shown as a quote'],
    visible: 'Careful with the migration.',
  },
  {
    name: 'table with a header row, a pipe in a cell and two paragraphs in a cell',
    adf: doc({
      type: 'table',
      attrs: { isNumberColumnEnabled: false, layout: 'default' },
      content: [
        row(cell('tableHeader', p(t('Name'))), cell('tableHeader', p(t('Value', mark('strong'))))),
        row(cell('tableCell', p(t('a|b'))), cell('tableCell', p(t('one')), p(t('two')))),
        row(cell('tableCell', p(t('c'))), cell('tableCell', p())),
      ],
    }),
    markdown: '| Name | **Value** |\n| --- | --- |\n| a\\|b | one two |\n| c | |',
    visible: 'NameValuea|bone twoc',
  },
  {
    name: 'table without header cells gets an empty header, and a merged cell is split',
    adf: doc({
      type: 'table',
      content: [
        row({ type: 'tableCell', attrs: { colspan: 2 }, content: [p(t('wide'))] }, cell('tableCell', p(t('x')))),
        row(cell('tableCell', p(t('1'))), cell('tableCell', p(t('2'))), cell('tableCell', p(t('3')))),
      ],
    }),
    markdown: '| | | |\n| --- | --- | --- |\n| wide | | x |\n| 1 | 2 | 3 |',
    losses: ['merged table cells split'],
    visible: 'widex123',
  },
  {
    name: 'mentions are plain @Name text, with or without the @ Jira puts in',
    adf: doc(
      p(
        t('Ask '),
        { type: 'mention', attrs: { id: '5b10a2844c20165700ede21g', text: '@Ada Lovelace', accessLevel: '' } },
        t(' or '),
        { type: 'mention', attrs: { id: '557058:abc', text: 'Grace' } },
        t(' or '),
        { type: 'mention', attrs: { id: '557058:def' } },
        t('.'),
      ),
    ),
    markdown: 'Ask @Ada Lovelace or @Grace or @unknown.',
    visible: 'Ask @Ada Lovelace or @Grace or @unknown.',
  },
  {
    name: 'emoji: the character, else the short name',
    adf: doc(
      p(
        t('Done '),
        { type: 'emoji', attrs: { shortName: ':white_check_mark:', id: '2705', text: '✅' } },
        t(' later '),
        { type: 'emoji', attrs: { shortName: ':custom_party:', id: 'abc-123' } },
      ),
    ),
    markdown: 'Done ✅ later :custom\\_party:',
    visible: 'Done ✅ later :custom_party:',
  },
  {
    name: 'date and status inline nodes are their text',
    adf: doc(
      p(t('Due '), { type: 'date', attrs: { timestamp: '1767225600000' } }, t(', '), {
        type: 'status',
        attrs: { text: 'In review', color: 'purple', localId: 's1' },
      }),
    ),
    markdown: 'Due 2026-01-01, In review',
    visible: 'Due 2026-01-01, In review',
  },
  {
    name: 'smart links become links, and an unsafe one is dropped',
    adf: doc(
      p(t('PR '), { type: 'inlineCard', attrs: { url: 'https://github.com/acme/app/pull/12' } }),
      { type: 'blockCard', attrs: { url: 'https://example.com/spec' } },
      p({ type: 'inlineCard', attrs: { url: 'javascript:alert(1)' } }, t('after')),
    ),
    markdown:
      'PR [https://github.com/acme/app/pull/12](https://github.com/acme/app/pull/12)\n\n[https://example.com/spec](https://example.com/spec)\n\nafter',
    losses: ['inlineCard without an address dropped'],
    visible: 'PR https://github.com/acme/app/pull/12 https://example.com/spec after',
  },
  {
    name: 'media: a Jira attachment is a note, an external image a link',
    adf: doc(
      {
        type: 'mediaSingle',
        attrs: { layout: 'center' },
        content: [
          {
            type: 'media',
            attrs: { id: 'a1b2c3', type: 'file', collection: 'jira-1', alt: 'screenshot_2.png', width: 800 },
          },
          { type: 'caption', content: [t('The failing page')] },
        ],
      },
      {
        type: 'mediaSingle',
        content: [
          { type: 'media', attrs: { type: 'external', url: 'https://example.com/diagram.png', alt: 'diagram' } },
        ],
      },
      {
        type: 'mediaGroup',
        content: [{ type: 'media', attrs: { id: 'x', type: 'file', collection: 'jira-1' } }],
      },
    ),
    markdown:
      '_Attachment not imported: screenshot\\_2.png_\n\nThe failing page\n\n[diagram](https://example.com/diagram.png)\n\n_Attachment not imported_',
    losses: ['attachment not imported'],
    visible: 'Attachment not imported: screenshot_2.png The failing page diagram Attachment not imported',
  },
  {
    name: 'a hard break is a line break; one at the end says nothing',
    adf: doc(p(t('line one'), { type: 'hardBreak' }, t('line two'), { type: 'hardBreak' })),
    markdown: 'line one\\\nline two',
    visible: 'line one line two',
  },
  {
    name: 'expand keeps its title and its content; layout and macros give their text',
    adf: doc(
      { type: 'expand', attrs: { title: 'Steps' }, content: [p(t('Open the page.'))] },
      {
        type: 'layoutSection',
        content: [
          { type: 'layoutColumn', attrs: { width: 50 }, content: [p(t('left'))] },
          { type: 'layoutColumn', attrs: { width: 50 }, content: [p(t('right'))] },
        ],
      },
      {
        type: 'extension',
        attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'toc', text: 'Table of contents' },
      },
      p(t('See '), {
        type: 'inlineExtension',
        attrs: { extensionType: 'com.atlassian.jira', extensionKey: 'jira-issue', text: 'PROJ-7' },
      }),
    ),
    markdown: '**Steps**\n\nOpen the page.\n\nleft\n\nright\n\nTable of contents\n\nSee PROJ-7',
    losses: ['macro "toc" read as text', 'macro "jira-issue" read as text'],
    visible: 'Steps Open the page. left right Table of contents See PROJ-7',
  },
  {
    name: 'marks Markdown has no word for are dropped with a note',
    adf: doc(
      p(
        t('under', mark('underline')),
        t(' '),
        t('red', mark('textColor', { color: '#ff0000' })),
        t(' '),
        t('H2O', mark('subsup', { type: 'sub' })),
      ),
    ),
    markdown: 'under red H2O',
    losses: ['mark "underline" dropped', 'mark "textColor" dropped', 'mark "subsup" dropped'],
    visible: 'under red H2O',
  },
  {
    name: 'a node that is not known becomes its text, whatever it holds',
    adf: doc(
      { type: 'futureBlock', content: [p(t('inside '), t('the block', mark('strong')))] },
      p(t('and '), { type: 'futureInline', content: [t('inline')] }),
      { type: 'orphan', attrs: { text: 'only an attribute' } },
    ),
    markdown: 'inside **the block**\n\nand inline\n\nonly an attribute',
    losses: ['node "futureBlock" read as text', 'node "futureInline" read as text', 'node "orphan" read as text'],
    visible: 'inside the block and inline only an attribute',
  },
  {
    name: 'text that looks like Markdown or HTML stays text',
    adf: doc(
      p(t('<script>alert(1)</script> & <b>bold</b> *not italic* _nor this_ [x](y) `tick` ~~no~~ \\ back')),
      p(t('# not a heading')),
      p(t('1. not a list')),
      p(t('- not a bullet')),
      p(t('> not a quote')),
      p(t('&#106;avascript:alert(1) and ![img](http://example.com/x.png)')),
    ),
    markdown: [
      '\\<script\\>alert(1)\\</script\\> \\& \\<b\\>bold\\</b\\> \\*not italic\\* \\_nor this\\_ \\[x\\](y) \\`tick\\` \\~\\~no\\~\\~ \\\\ back',
      '\\# not a heading',
      '1\\. not a list',
      '\\- not a bullet',
      '\\> not a quote',
      '\\&#106;avascript:alert(1) and !\\[img\\]([http://example.com/x.png](http://example.com/x.png))',
    ].join('\n\n'),
    visible:
      '<script>alert(1)</script> & <b>bold</b> *not italic* _nor this_ [x](y) `tick` ~~no~~ \\ back # not a heading 1. not a list - not a bullet > not a quote &#106;avascript:alert(1) and ![img](http://example.com/x.png)',
  },
  {
    name: 'neighbours that share bold but differ in other marks nest into one bold span, not **a****b**',
    adf: doc(
      p(
        t('Hello', mark('strong')),
        t('World', mark('strong'), mark('em')),
        t(' and '),
        t('a', mark('strong'), mark('code')),
        t('b', mark('strong')),
        t(' then '),
        t('x', mark('strong'), mark('em')),
        t('y', mark('strong'), mark('code')),
        t('z', mark('strong')),
      ),
    ),
    markdown: '**Hello*World*** and **`a`b** then ***x*`y`z**',
    visible: 'HelloWorld and ab then xyz',
  },
  {
    name: 'a run that shares bold, italic or strike and has a letter right after it drops the span and keeps no asterisk of the inner marks',
    adf: doc(
      p(t('a.', mark('strong')), t('b.', mark('strong'), mark('em')), t('c')),
      p(t('a.', mark('strike')), t('b.', mark('strike'), mark('em')), t('c')),
      p(t('a.', mark('em')), t('b.', mark('em'), mark('code')), t('c')),
      p(t('a.', mark('strong')), t('b.', mark('strong'), mark('em')), t(' c')),
      p(t('x', mark('strong')), t('y', mark('strong'), mark('em')), t('z')),
    ),
    markdown: ['a.b.c', 'a.b.c', 'a.`b.`c', '**a.*b.*** c', 'x*y*z'].join('\n\n'),
    visible: 'a.b.c a.b.c a.b.c a.b. c xyz',
    losses: ['emphasis dropped next to a letter and a punctuation mark'],
  },
  {
    name: 'a real-shaped Jira description: heading, text, list, code, table and an attachment together',
    adf: doc(
      { type: 'heading', attrs: { level: 2 }, content: [t('Steps to reproduce')] },
      {
        type: 'orderedList',
        attrs: { order: 1 },
        content: [
          li(p(t('Open '), t('Settings', mark('strong')), t(' > '), t('Profile', mark('code')))),
          li(p(t('Change the name to '), t('Zoë', mark('em'))), {
            type: 'bulletList',
            content: [
              li(p(t('then press ')), {
                type: 'mediaGroup',
                content: [{ type: 'media', attrs: { id: 'x', type: 'file', collection: 'c', alt: 'save.png' } }],
              }),
            ],
          }),
        ],
      },
      p(t('Error in the console:')),
      { type: 'codeBlock', attrs: { language: 'text' }, content: [t('TypeError: x is undefined')] },
      {
        type: 'table',
        content: [
          row(cell('tableHeader', p(t('Browser'))), cell('tableHeader', p(t('Works')))),
          row(cell('tableCell', p(t('Firefox'))), cell('tableCell', p(t('no')))),
        ],
      },
      p(t('cc '), { type: 'mention', attrs: { id: '1', text: '@Ada' } }),
    ),
    markdown: [
      '## Steps to reproduce',
      '1. Open **Settings** \\> `Profile`\n2. Change the name to *Zoë*\n   - then press\n\n     _Attachment not imported: save.png_',
      'Error in the console:',
      '```text\nTypeError: x is undefined\n```',
      '| Browser | Works |\n| --- | --- |\n| Firefox | no |',
      'cc @Ada',
    ].join('\n\n'),
    losses: ['attachment not imported'],
    visible:
      'Steps to reproduce Open Settings > Profile Change the name to Zoë then press Attachment not imported: save.png Error in the console: TypeError: x is undefined BrowserWorksFirefoxno cc @Ada',
  },
];

export interface AdfAddressCase {
  readonly name: string;
  readonly adf: unknown;
  /** The Markdown the converter makes. */
  readonly markdown: string;
  /** What the renderer shows as text: the words of the document, exactly as written. */
  readonly visible: string;
  /** The `href` of every link the renderer makes of `markdown`, in order. A bare address must keep its target as written. */
  readonly hrefs: readonly string[];
}

const strong = mark('strong');
const em = mark('em');
const bare = (name: string, text: string, markdown: string, hrefs: readonly string[]): AdfAddressCase => ({
  name,
  adf: doc(p(t(text))),
  markdown,
  visible: text,
  hrefs,
});

/**
 * Addresses written as plain text, the way people paste them into a Jira comment. The renderer links them by itself, so
 * the converter must not escape what is inside them: the link target would get the backslashes (`a\_b` is `a%5C_b`).
 */
export const adfAddressCases: readonly AdfAddressCase[] = [
  bare(
    'underscores in the path',
    'https://x.test/a_b/c_d_e',
    '[https://x.test/a\\_b/c\\_d\\_e](https://x.test/a_b/c_d_e)',
    ['https://x.test/a_b/c_d_e'],
  ),
  bare(
    'ampersands in the query',
    'https://x.test/a_b?x=1&y=2&z',
    '[https://x.test/a\\_b?x=1\\&y=2\\&z](https://x.test/a_b?x=1&y=2&z)',
    ['https://x.test/a_b?x=1&y=2&z'],
  ),
  bare(
    'an entity written in the query stays the characters written',
    'https://x.test/?a=1&amp;b=2',
    '[https://x.test/?a=1\\&amp;b=2](https://x.test/?a=1\\&amp;b=2)',
    ['https://x.test/?a=1&amp;b=2'],
  ),
  bare(
    'a tilde, an asterisk and a quote inside',
    "https://x.test/~u/a*b'c",
    "[https://x.test/\\~u/a\\*b'c](https://x.test/~u/a*b'c)",
    ["https://x.test/~u/a*b'c"],
  ),
  bare(
    'balanced parentheses belong to the address',
    'https://x.test/wiki/A_(b)_c',
    '[https://x.test/wiki/A\\_(b)\\_c](https://x.test/wiki/A_\\(b\\)_c)',
    ['https://x.test/wiki/A_(b)_c'],
  ),
  bare(
    'parentheses around the address do not',
    '(see https://x.test/a_b)',
    '(see [https://x.test/a\\_b](https://x.test/a_b))',
    ['https://x.test/a_b'],
  ),
  bare(
    'a closing parenthesis and a dot after balanced ones',
    'https://x.test/a_(b).',
    '[https://x.test/a\\_(b)](https://x.test/a_\\(b\\)).',
    ['https://x.test/a_(b)'],
  ),
  bare(
    'a sentence dot, a comma, a colon and a question mark stay out',
    'https://x.test/a_b. Or https://x.test/c_d, then https://x.test/e_f: or https://x.test/g_h?',
    '[https://x.test/a\\_b](https://x.test/a_b). Or [https://x.test/c\\_d](https://x.test/c_d), then [https://x.test/e\\_f](https://x.test/e_f): or [https://x.test/g\\_h](https://x.test/g_h)?',
    ['https://x.test/a_b', 'https://x.test/c_d', 'https://x.test/e_f', 'https://x.test/g_h'],
  ),
  bare(
    'quotes, an exclamation mark and a trailing underscore stay out',
    '"https://x.test/a_b" https://x.test/c_d! https://x.test/e_f_',
    '"[https://x.test/a\\_b](https://x.test/a_b)" [https://x.test/c\\_d](https://x.test/c_d)! [https://x.test/e\\_f](https://x.test/e_f)\\_',
    ['https://x.test/a_b', 'https://x.test/c_d', 'https://x.test/e_f'],
  ),
  bare(
    'angle brackets around the address stay text',
    '<https://x.test/a_b>',
    '\\<[https://x.test/a\\_b](https://x.test/a_b)\\>',
    ['https://x.test/a_b'],
  ),
  bare('a bare host gets its slash, the host its lower case', 'HTTPS://X.test', '[HTTPS://X.test](https://x.test/)', [
    'https://x.test/',
  ]),
  bare(
    'a backslash inside is part of the address',
    'https://x.test/a\\b',
    '[https://x.test/a\\\\b](https://x.test/a%5Cb)',
    ['https://x.test/a%5Cb'],
  ),
  bare('a www address', 'see www.x.test/a_b.', 'see [www.x.test/a\\_b](https://www.x.test/a_b).', [
    'https://www.x.test/a_b',
  ]),
  bare(
    'an e-mail address with an underscore',
    'mail john_doe@x.test now',
    'mail [john\\_doe@x.test](mailto:john_doe@x.test) now',
    ['mailto:john_doe@x.test'],
  ),
  bare('an e-mail address without one is left to the renderer', 'mail john@x.test now', 'mail john@x.test now', [
    'mailto:john@x.test',
  ]),
  bare(
    'not an address: another scheme, a letter before, a bare scheme',
    'ftp://x.test/a_b foohttps://x.test/a_b https://',
    'ftp://x.test/a\\_b foohttps://x.test/a\\_b https://',
    [],
  ),
  bare(
    'the renderer links an address after a digit, not after a letter',
    '1https://x.test/a_b xhttps://x.test/c_d',
    '1[https://x.test/a\\_b](https://x.test/a_b) xhttps://x.test/c\\_d',
    ['https://x.test/a_b'],
  ),
  {
    name: 'an address in bold, in italic and between them, next to the marks',
    adf: doc(
      p(
        t('Bold '),
        t('https://x.test/a_b', strong),
        t(' and '),
        t('https://x.test/c_d', em),
        t(' then https://x.test/e_f '),
        t('end', em),
      ),
    ),
    markdown:
      'Bold **[https://x.test/a\\_b](https://x.test/a_b)** and *[https://x.test/c\\_d](https://x.test/c_d)* then [https://x.test/e\\_f](https://x.test/e_f) *end*',
    visible: 'Bold https://x.test/a_b and https://x.test/c_d then https://x.test/e_f end',
    hrefs: ['https://x.test/a_b', 'https://x.test/c_d', 'https://x.test/e_f'],
  },
  {
    name: 'an address with an asterisk after it: the asterisk is text, and italic text next to the address is not part of it',
    adf: doc(p(t('https://x.test/a_b'), t(' and '), t('go', em), t(' https://x.test/c_d'), t('*', em))),
    markdown: '[https://x.test/a\\_b](https://x.test/a_b) and *go* [https://x.test/c\\_d](https://x.test/c_d)*\\**',
    visible: 'https://x.test/a_b and go https://x.test/c_d*',
    hrefs: ['https://x.test/a_b', 'https://x.test/c_d'],
  },
  {
    name: 'an address in a link is text, in a code span it is code',
    adf: doc(
      p(
        t('https://x.test/a_b', mark('link', { href: 'https://other.test/p_q' })),
        t(' '),
        t('https://x.test/c_d', mark('code')),
      ),
    ),
    markdown: '[https://x.test/a\\_b](https://other.test/p_q) `https://x.test/c_d`',
    visible: 'https://x.test/a_b https://x.test/c_d',
    hrefs: ['https://other.test/p_q'],
  },
];
