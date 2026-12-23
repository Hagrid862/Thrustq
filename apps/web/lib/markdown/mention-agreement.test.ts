import { parseMentions } from '@thrustq/shared';
import type { Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';

// The server tells the people `parseMentions` finds; the page shows the links of the Markdown parser here. These
// compare the two on many texts put together from pieces of Markdown, the same ones on every run.

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

const target = /^mention:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The people the page shows a mention link of, `[…](mention:<id>)` as written. */
function shown(markdown: string): string[] {
  const found = new Set<string>();
  const walk = (node: Nodes) => {
    // A footnote is shown as it was typed.
    if (node.type === 'footnoteDefinition') return;
    const id = node.type === 'link' ? target.exec(node.url)?.[1] : undefined;
    if (node.type === 'link' && id) {
      const source = markdown.slice(node.position?.start.offset, node.position?.end.offset);
      if (source.startsWith('[') && source.endsWith(`](${node.url})`)) found.add(id.toLowerCase());
    }
    // So are no cells past the header's.
    if (node.type === 'table') for (const row of node.children) row.children.splice(node.align?.length ?? 0);
    if ('children' in node) node.children.forEach(walk);
  };
  walk(parser.parse(markdown));
  return [...found].sort();
}

// `M` is a mention of a new person.
const lineStarts = [
  '',
  '',
  '',
  ...'> |- |* |1. |2. |10) |+ |-|>|  |   |    |     |\t|# |```|~~~|- [ ] |---|===|***|___|[x]: |[@a]: |[^x]: |||<div>|</div>|</p|<!--|<pre>|<a>|<?|<!X'.split(
    '|',
  ),
  '|',
  '01. ',
];
const blockPieces = [
  ...'M M M a ` `` ``` [ ] ( ) < > ! \\ - : " \' * _ ~~ # [x] [^x] [@a] --> </pre> ?> <b> </b> <http:// www.a.com http://a.b/ a@b.co ]( mention: = / &#96; { } ![ . `a` :- > -'.split(
    ' ',
  ),
  ' ',
  '  ',
  '\t',
  '<a b="',
  '- ',
  '> ',
  '|',
  '|-|',
  '\0',
  '\u00a0',
  '\u2028',
];
const inlinePieces = [
  ...'M M M M a ` `` ``` [ ] [ ] ( ) < > ! ![ \\ " \' * _ ~ ](u) ](<u>) ]( [y] [^x] [y][] --> <!-- <? ?> <!X <![CDATA[ ]]> <http://x <a@b.co> </a> <br/> www.a.com http://a.b HTTPS://c_d.e www.a_b.c a@b.co x.y@ @ . & &amp; ; { } ^ : = ? # mention: / - + é (a a) [@a] "> \'>'.split(
    ' ',
  ),
  ' ',
  '  ',
  '\n',
  '\n',
  '\\\n',
  '\t',
  '\u00a0',
  '\u3002',
  '](u "t")',
  '<a b="',
  "<a b='",
  '<a ',
  '<a b=',
  '<x ',
  '=',
  '/',
  '/>',
  '>',
  '[ y ]',
  '|',
];
const definitions = [
  '[y]: /u',
  '[^x]: n',
  '[@a]: /u',
  '[Y]: <a> "t',
  '[a[b]]: /u',
  '[y]:',
  "[a]: /u 't'",
  '[\\]]: /u',
  'M',
];
const tablePieces = [
  ...'M M | | | - - : a ` \\ [^x] # === --- ``` <div> <!-- --> [y] ![ ](u) ['.split(' '),
  ' ',
  ' ',
  '[^x]: ',
  '[y]: /u',
  '> ',
  '- ',
  '1. ',
  '  ',
  '    ',
  '\t',
  '\u00a0',
  '\n',
  '\n',
  '\n',
  '\n',
  '\n\n',
  '\r\n',
  '\r',
];

/** A text of each kind, from a generator that gives the same texts for the same seed. */
function texts(seed: number) {
  let state = seed;
  const below = (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
  const pick = (from: readonly string[]) => from[below(from.length)] as string;
  let people = 0;
  const piece = (from: readonly string[]) => {
    const next = pick(from);
    if (next !== 'M') return next;
    return `[@a](mention:0193f800-0000-7000-8000-${(++people).toString(16).padStart(12, '0')})`;
  };
  const run = (from: readonly string[], most: number) =>
    Array.from({ length: below(most) }, () => piece(from)).join('');

  return {
    blocks: () =>
      Array.from({ length: 1 + below(8) }, () => {
        if (below(6) === 0) return below(3) === 0 ? '  ' : '';
        const starts = Array.from({ length: 1 + below(3) }, () => pick(lineStarts)).join('');
        return starts + run(blockPieces, 6);
      }).join('\n'),
    inline: () => {
      let text = run(inlinePieces, 30);
      if (below(3) === 0) text += `\n\n${pick(definitions).replace('M', () => piece(['M']))}`;
      if (below(8) === 0) text = `|a|b|\n|-|-|\n${text}`;
      if (below(8) === 0) text = `${text}\n|-|-|`;
      return text;
    },
    tables: () => run(tablePieces, 30),
  };
}

describe('parseMentions and the Markdown the page shows', () => {
  it.each(['blocks', 'inline', 'tables'] as const)('agree on generated %s', { timeout: 30_000 }, (kind) => {
    const make = texts(1)[kind];
    let mentions = 0;
    for (let i = 0; i < 3_000; i++) {
      const markdown = make();
      const expected = shown(markdown);
      mentions += expected.length;
      expect(parseMentions(markdown).sort(), JSON.stringify(markdown)).toEqual(expected);
    }
    // The texts do hold mentions: an empty list on both sides proves nothing.
    expect(mentions).toBeGreaterThan(500);
  });
});
