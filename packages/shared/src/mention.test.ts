import { describe, expect, it } from 'vitest';
import { formatMention, isMentionUserId, MENTION_SCHEME, newMentions, parseMentions } from './mention.js';

const ana = '0193f800-0000-7000-8000-00000000000a';
const ben = '0193f800-0000-7000-8000-00000000000b';
const cleo = '0193f800-0000-7000-8000-00000000000c';
const mention = (name: string, id: string) => `[@${name}](mention:${id})`;

/** The milliseconds of the fastest of three runs, so a busy machine does not count against a tight limit. */
function fastest(read: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    read();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/**
 * Fails when `text` takes many times as long as `control`, which is as long and asks for the same work but for the one
 * thing tested. Both are timed here, so the speed of the machine does not matter, as it would for a limit in
 * milliseconds. The 20 ms keep very short times from being compared.
 */
function expectAsFast(text: string, control: string): void {
  expect(fastest(() => parseMentions(text))).toBeLessThan(5 * fastest(() => parseMentions(control)) + 20);
}

describe('parseMentions', () => {
  it('finds a mention, whatever the name in the text says', () => {
    expect(parseMentions(`Hi ${mention('Ana', ana)}, please look.`)).toEqual([ana]);
    expect(parseMentions(`Hi ${mention('Somebody else', ana)}`)).toEqual([ana]);
    expect(parseMentions('nothing here')).toEqual([]);
    expect(parseMentions('')).toEqual([]);
  });

  it('finds several mentions once each, in the order they appear, in lower case', () => {
    const text = `${mention('Ben', ben)} and ${mention('Ana', ana)}\n\n- ${mention('Ben', ben)}\n- ${mention('Cleo', cleo.toUpperCase())}`;
    expect(parseMentions(text)).toEqual([ben, ana, cleo]);
  });

  it('finds mentions in headings, lists, quotes, tables, emphasis and CRLF text', () => {
    expect(parseMentions(`# ${mention('Ana', ana)}`)).toEqual([ana]);
    expect(parseMentions(`> quoted ${mention('Ana', ana)}`)).toEqual([ana]);
    expect(parseMentions(`**${mention('Ana', ana)}**`)).toEqual([ana]);
    expect(parseMentions(`| a |\n| - |\n| ${mention('Ana', ana)} |`)).toEqual([ana]);
    expect(parseMentions(`one\r\n${mention('Ben', ben)}\r\ntwo`)).toEqual([ben]);
  });

  it('ignores a mention in a code span', () => {
    expect(parseMentions(`\`${mention('Ana', ana)}\``)).toEqual([]);
    expect(parseMentions(`\`\`a \` ${mention('Ana', ana)}\`\``)).toEqual([]);
    expect(parseMentions(`\`a\` ${mention('Ben', ben)} \`${mention('Ana', ana)}\``)).toEqual([ben]);
    // A code span may run over a line break, not over a blank line.
    expect(parseMentions(`\`one\n${mention('Ana', ana)}\``)).toEqual([]);
    expect(parseMentions(`\`one\n\n${mention('Ana', ana)}\``)).toEqual([ana]);
  });

  it('counts a backtick that closes nothing as text', () => {
    expect(parseMentions(`a \` b ${mention('Ana', ana)}`)).toEqual([ana]);
    expect(parseMentions(`\`\`a\` ${mention('Ana', ana)}`)).toEqual([ana]);
  });

  it('ignores a mention in a fenced code block, and finds the ones after it', () => {
    expect(parseMentions(`\`\`\`\n${mention('Ana', ana)}\n\`\`\`\n${mention('Ben', ben)}`)).toEqual([ben]);
    expect(parseMentions(`~~~ts\n${mention('Ana', ana)}\n~~~`)).toEqual([]);
    // A fence is closed only by the same character at the same length or more.
    expect(parseMentions(`\`\`\`\`\n\`\`\`\n${mention('Ana', ana)}\n\`\`\`\`\n${mention('Ben', ben)}`)).toEqual([ben]);
    expect(parseMentions(`\`\`\`\n~~~\n${mention('Ana', ana)}\n~~~`)).toEqual([]);
    // Not closed: the block runs to the end.
    expect(parseMentions(`\`\`\`\n${mention('Ana', ana)}`)).toEqual([]);
    // Three backticks and text with a backtick after them are a code span, not a fence.
    expect(parseMentions(`\`\`\`a\` ${mention('Ana', ana)}`)).toEqual([ana]);
  });

  it.each([
    ['`', 'U+2028', '\u2028'],
    ['`', 'U+2029', '\u2029'],
    ['~', 'U+2028', '\u2028'],
    ['~', 'U+2029', '\u2029'],
  ])('reads a long run of %s with text and %s quickly', (char, _name, separator) => {
    const run = char.repeat(100_000);
    // Neither character ends a line: at its start the run opens a fence, closed by the run below it; after a word it
    // is read as text of the paragraph.
    const fenced = `${run}a${separator} ${mention('Ana', ana)}\n${run}\n${mention('Ben', ben)}`;
    const inLine = `x ${run}a${separator} ${mention('Ana', ana)}`;
    expect(fastest(() => expect(parseMentions(fenced)).toEqual([ben]))).toBeLessThan(250);
    expect(fastest(() => expect(parseMentions(inLine)).toEqual([ana]))).toBeLessThan(250);
  });

  it.each([
    ['one kind of link start', '[](a (', ' '],
    ['one kind of link start', '[](a (', '\t'],
    ['a quoted title between two in parentheses', '[](a ([](a ""', ' '],
    ['a quoted title between two in parentheses', '[](a ([](a ""', '\t'],
    ['two quoted titles between them', '[](a ([](a ""[](a \'\'', ' '],
  ])('reads the white space after a shared closer once, with %s (%#)', (_name, unit, space) => {
    const head = `${mention('Ana', ana)} ${unit.repeat(Math.floor(50_000 / unit.length))})`;
    const text = `${head}${space.repeat(99_900 - head.length)}x`;
    expect(parseMentions(text)).toEqual([ana]);
    expectAsFast(text, `${head}${'y'.repeat(99_900 - head.length)}x`);
  });

  it.each(['- ', '* '])('reads a line of %j list markers like one of numbered markers', (markers) => {
    // A dash or a star may start a thematic break, a number can't: the line must not be searched for one at each marker.
    const line = (marker: string) => `${marker.repeat(400_000 / marker.length)}x ${mention('Ana', ana)}`;
    expectAsFast(line(markers), line('1. '));
  });

  it('reads a long run of dots in an address once', () => {
    const line = (filler: string) => `${mention('Ana', ana)} www.a${filler.repeat(25_000)}x`;
    expect(parseMentions(line('.'))).toEqual([ana]);
    expectAsFast(line('.'), line('a'));
  });

  it('stays fast when many backtick runs have no closer', () => {
    // Runs of distinct lengths, then as many short runs as fit.
    const lengths = Array.from({ length: 260 }, (_, at) => '`'.repeat(at + 3)).join('a');
    const text = `${lengths} ${'`a '.repeat(Math.floor((100_000 - lengths.length) / 3))}`.slice(0, 100_000);
    expect(fastest(() => expect(parseMentions(`${text} ${mention('Ana', ana)}`)).toEqual([ana]))).toBeLessThan(250);
  });

  it('ignores a mention in an indented code block, not in a list or a paragraph', () => {
    expect(parseMentions(`text\n\n    ${mention('Ana', ana)}\n\n${mention('Ben', ben)}`)).toEqual([ben]);
    expect(parseMentions(`\t${mention('Ana', ana)}`)).toEqual([]);
    expect(parseMentions(`    one\n\n    ${mention('Ana', ana)}`)).toEqual([]);
    // Indented under a paragraph: the paragraph goes on.
    expect(parseMentions(`text\n    ${mention('Ana', ana)}`)).toEqual([ana]);
    // Indented under a list item: a continuation of the item.
    expect(parseMentions(`- item\n\n    ${mention('Ana', ana)}`)).toEqual([ana]);
    expect(parseMentions(`1. item\n    - sub ${mention('Ana', ana)}`)).toEqual([ana]);
  });

  it('ignores an image, an escaped bracket and a link to anything but a mention', () => {
    expect(parseMentions(`![${mention('Ana', ana).slice(1)}`)).toEqual([]);
    expect(parseMentions(`![@Ana](mention:${ana})`)).toEqual([]);
    expect(parseMentions(`\\[@Ana](mention:${ana})`)).toEqual([]);
    expect(parseMentions(`[@Ana](https://example.com/mention:${ana})`)).toEqual([]);
    expect(parseMentions(`[@Ana](mention: ${ana})`)).toEqual([]);
    expect(parseMentions(`[@Ana](MENTION:${ana})`)).toEqual([]);
    expect(parseMentions(`[@Ana](Mention:${ana})`)).toEqual([]);
    expect(parseMentions(`[@Ana] (mention:${ana})`)).toEqual([]);
    expect(parseMentions(`<mention:${ana}>`)).toEqual([]);
  });

  it('ignores an id that is not a user id', () => {
    for (const id of ['abc', '', `${ana}x`, ana.slice(1), 'javascript:alert(1)', `${ana}x)`]) {
      expect(parseMentions(`[@Ana](mention:${id})`)).toEqual([]);
    }
    expect(isMentionUserId(ana)).toBe(true);
    expect(isMentionUserId(ana.toUpperCase())).toBe(true);
    expect(isMentionUserId('abc')).toBe(false);
  });

  it('keeps a person who left: it only finds the id', () => {
    // Whether the person is still a member is not in the text. The server decides who can be told.
    expect(parseMentions(`${mention('A former member', ana)} wrote this.`)).toEqual([ana]);
  });

  it('reads a name with brackets and a name that holds hostile text', () => {
    expect(parseMentions(`[@A \\[B\\]](mention:${ana})`)).toEqual([ana]);
    expect(parseMentions(`[@<script>alert(1)</script>](mention:${ana})`)).toEqual([ana]);
    expect(parseMentions(`[@](mention:${ana})`)).toEqual([ana]);
  });

  it('is fast on a long text with many backticks and brackets', () => {
    const started = performance.now();
    expect(parseMentions(`${'['.repeat(100_000)}${mention('Ana', ana)}`)).toEqual([ana]);
    // A mention in each: a text without one is not read at all.
    expect(parseMentions(`${mention('Ana', ana)} ${'`'.repeat(80_001)}`)).toEqual([ana]);
    expect(parseMentions(`${'[a\\'.repeat(30_000)} ${mention('Ana', ana)}`)).toEqual([ana]);
    expect(performance.now() - started).toBeLessThan(2000);
    const many = Array.from({ length: 2000 }, (_, n) =>
      mention('P', `0193f800-0000-7000-8000-${n.toString(16).padStart(12, '0')}`),
    ).join(' ');
    expect(parseMentions(many)).toHaveLength(2000);
  });
});

// Each text holds `A` for a mention of Ana and `B` for one of Ben. The page shows the first list as mentions.
const read = (text: string) =>
  parseMentions(text.replaceAll('A', mention('a', ana)).replaceAll('B', mention('b', ben)));

describe('parseMentions reads a text as the page shows it', () => {
  it.each([
    ['an unpaired backtick in a heading', '# Press `\nA runs `it'],
    ['an unpaired backtick in the item before', '- press `\n- A `'],
    ['an unpaired backtick in the quote before', '> press `\n\nA `'],
    ['an unpaired backtick in another table cell', '| ` | A | ` |\n|-|-|-|'],
    ['an unpaired backtick in the header of a table', '| ` |\n|-|\n| A ` |'],
    ['a backtick before a thematic break', '`\n***\nA `'],
    ['a backtick before a setext underline', '`\n===\nA `'],
    ['a fence inside a quote that has ended', '> ```\nA'],
    ['a fence inside a list item that has ended', '- ```\n\nA'],
    ['a backtick inside raw HTML', '<a title="`">A `'],
    ['a backtick inside an autolink', '<http://a.b/`>A `'],
    ['a label over two lines', `[@Ana\nLee](mention:${ana})`],
    ['a label with brackets in pairs', `[@Ana [Lee]](mention:${ana})`],
    ['a label with a code span that holds a bracket', `[@\`]\`](mention:${ana})`],
    ['a list item that starts with an indented line', '-\n  A'],
    ['a footnote call before it', '[^1] A\n\n[^1]: a note'],
    ['a name that is not defined, before it', '[x]A'],
    ['a tag name that is no HTML', '<1>\nA'],
    ['a slash that ends the value of an attribute, so there is no tag', `<a b=[/](mention:${ana})>`],
    ['a numbered line that does not start at a plain 1', 'text\n01.     A'],
  ])('tells the person with %s', (_name, text) => {
    expect(read(text)).toEqual([ana]);
  });

  it.each([
    ['a fence inside a quote', '> ```\n> A\n> ```'],
    ['a fence inside a list item', '- ```\n  A'],
    ['indented code inside a quote', '>     A'],
    ['indented code inside a list item', '-     A'],
    ['indented code under a heading', '# Log\n    A'],
    ['indented code after an empty list item', '-\n\n    A'],
    ['a code span over the lines of a quote', '> `\nA `'],
    ['an HTML comment', '<!-- A -->'],
    ['an HTML comment over blank lines', '<!--\n\nA\n\n-->'],
    ['an HTML comment in a line', 'a <!-- A --> b'],
    ['an HTML block', '<div>\nA\n</div>'],
    ['a pre block', '<pre>\n\nA'],
    ['a tag alone on its line', '<a>\nA'],
    ['an attribute of a tag', 'x <a title="A">'],
    ['the description of an image', '![a A b](https://example.com/i.png)'],
    ['a link reference definition', '[x]: /u "A"'],
    ['a footnote', '[^1]: A'],
    ['a later line of a footnote', 'a[^1]\n\n[^1]: a\n\n    A'],
    ['a table cell past the header', '| a |\n|-|\n| b | A |'],
    ['an address written as it is, run into it', 'www.example.comA'],
    ['an address with a path, run into it', 'see https://example.com/A'],
    ['a code span over its pipe, outside a table', '`a | A`'],
    ['a fence after U+2028 in the line', '~~~a\u2028 A'],
    ['an address in an attribute that is no tag', '<a href=http://example.com/>A</a>'],
    ['code in quotes nested deep', `${'>'.repeat(250)} \`A\``],
  ])('tells nobody for a mention in %s', (_name, text) => {
    expect(read(text)).toEqual([]);
  });

  it('tells the person of the inner link, and not of one around it', () => {
    expect(read(`[x A y](mention:${ben})`)).toEqual([ana]);
    expect(read('[A](https://example.com)')).toEqual([ana]);
    expect(read('[A][x]\n\n[x]: /u')).toEqual([ana]);
  });

  it('follows the names that are defined', () => {
    // `[x][@a]` is a link to what `@a` names, so what follows it is text.
    expect(read(`[x][@a](mention:${ana})\n\n[@a]: /u`)).toEqual([]);
    expect(read(`[x][@a](mention:${ana})`)).toEqual([ana]);
  });

  it('reads the parts of a mention name that could end it', () => {
    for (const name of ['a <b', '<http://x', '<a b="', 'a | b', 'www.example.com', 'a@b.co', '![x]']) {
      const written = formatMention(name, ben);
      expect(parseMentions(`${written} ">`), name).toEqual([ben]);
      expect(parseMentions(`| a |\n|-|\n| ${written} |`), name).toEqual([ben]);
    }
  });

  it.each([
    '[',
    '![',
    '[a](',
    '[](a (',
    '[a](x "',
    '[a](<',
    '[^',
    '`a ``',
    '<a ',
    '<a b="',
    '<!--',
    '<![CDATA[',
    '_www.',
    'www.a_.',
    'http://a.b/....',
    '> ',
    '- ',
    '- - ',
    '-\n',
    '|',
    '|a|\n|-|\n',
    '[x]: a "',
    '===\n',
    '&a;',
  ])('reads a long hostile text of %j in time', (unit) => {
    const long = unit.repeat(Math.ceil(100_000 / unit.length)).slice(0, 100_000);
    const start = performance.now();
    for (const text of [`${long} A`, `A ${long}`, `[y]: /u\n\n[^z]: n\n\n${long}${']'.repeat(20_000)}A`]) read(text);
    read(`${unit.repeat(300)}\n${'\n'.repeat(50_000)}A`);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('newMentions', () => {
  it('is every mention when there was none before', () => {
    expect(newMentions('', `${mention('Ana', ana)} ${mention('Ben', ben)}`)).toEqual([ana, ben]);
  });

  it('leaves out a mention that was already there, whatever it looked like', () => {
    expect(newMentions(mention('Ana', ana), `${mention('Ann', ana)} ${mention('Ben', ben)}`)).toEqual([ben]);
    expect(newMentions(mention('Ana', ana), `moved: ${mention('Ana', ana)}`)).toEqual([]);
  });

  it('counts a mention that was in code before and is not now, and the other way round', () => {
    expect(newMentions(`\`${mention('Ana', ana)}\``, mention('Ana', ana))).toEqual([ana]);
    expect(newMentions(mention('Ana', ana), `\`${mention('Ana', ana)}\``)).toEqual([]);
  });

  it('is nothing for text without a mention, or with fewer', () => {
    expect(newMentions(mention('Ana', ana), 'no one')).toEqual([]);
    expect(newMentions('', '')).toEqual([]);
  });
});

describe('formatMention', () => {
  it('writes the format of P9 and reads back', () => {
    expect(formatMention('Ana', ana)).toBe(`[@Ana](${MENTION_SCHEME}${ana})`);
    for (const name of ['Ana', 'A [B] C', 'back\\slash', 'two\nlines', '`code`']) {
      expect(parseMentions(formatMention(name, ben))).toEqual([ben]);
    }
  });

  it('keeps a backtick of the name from pairing with one in the text around it', () => {
    const written = formatMention('O`Brien', ben);
    expect(written).not.toContain('`');
    expect(parseMentions(`Press \` then ask ${written}.`)).toEqual([ben]);
    expect(parseMentions(`${written} runs \`pnpm check\``)).toEqual([ben]);
  });
});
