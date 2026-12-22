import { describe, expect, it } from 'vitest';
import { formatMention, isMentionUserId, MENTION_SCHEME, newMentions, parseMentions } from './mention.js';

const ana = '0193f800-0000-7000-8000-00000000000a';
const ben = '0193f800-0000-7000-8000-00000000000b';
const cleo = '0193f800-0000-7000-8000-00000000000c';
const mention = (name: string, id: string) => `[@${name}](mention:${id})`;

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
    const text = `${char.repeat(100_000)}a${separator} ${mention('Ana', ana)}`;
    const start = performance.now();
    expect(parseMentions(text)).toEqual([ana]);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('stays fast when many backtick runs have no closer', () => {
    // Runs of distinct lengths, then as many short runs as fit.
    const lengths = Array.from({ length: 260 }, (_, at) => '`'.repeat(at + 3)).join('a');
    const text = `${lengths} ${'`a '.repeat(Math.floor((100_000 - lengths.length) / 3))}`.slice(0, 100_000);
    const start = performance.now();
    parseMentions(text);
    expect(performance.now() - start).toBeLessThan(100);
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
    expect(parseMentions(`${'`'.repeat(1)}${'``'.repeat(40_000)}`)).toEqual([]);
    expect(parseMentions(`${'[a\\'.repeat(30_000)}`)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
    const many = Array.from({ length: 2000 }, (_, n) =>
      mention('P', `0193f800-0000-7000-8000-${n.toString(16).padStart(12, '0')}`),
    ).join(' ');
    expect(parseMentions(many)).toHaveLength(2000);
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
