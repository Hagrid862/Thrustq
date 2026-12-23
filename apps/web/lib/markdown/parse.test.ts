import type { Nodes } from 'mdast';
import { describe, expect, it } from 'vitest';
import { parseMarkdown, treeCost } from './parse';

const fill = (part: string, length: number) => part.repeat(Math.ceil(length / part.length)).slice(0, length);

function nodes(tree: Nodes): Nodes[] {
  return [tree, ...('children' in tree ? tree.children.flatMap(nodes) : [])];
}

describe('parseMarkdown', () => {
  it.each([
    ['a long document', fill('## Title\n\nSome words, then **bold** and a [link](https://example.com).\n\n', 100_000)],
    ['a long log in a fence', `Log:\n\n\`\`\`\n${fill('12:00 INFO [worker] done *ok*\n', 90_000)}\n\`\`\``],
    ['a long log with no fence', fill('12:00 INFO [worker] request done id=ab_cd status=200\n', 90_000)],
    ['a long log after a fence that follows a line', `text\n\`\`\`\nx\n\`\`\`\n\n\`\`\`\n${fill('[x] y\n', 60_000)}`],
    ['a long list', fill('- [ ] **one** [link](https://example.com) `code`\n', 40_000)],
    ['a long table', `|a|b|c|\n|-|-|-|\n${fill('|1|2|3|\n', 30_000)}`],
  ])('reads %s', (_name, markdown) => {
    expect(parseMarkdown(markdown)).not.toBeNull();
  });

  it.each([
    ['a tree over the depth limit', fill('> ', 2_000)],
    ['a list over the item limit', fill('- a\n', 44_000)],
    ['a table over the limit of cells nobody wrote', `${'|a'.repeat(100)}|\n${'|-'.repeat(100)}|\n${fill('a\n', 100)}`],
    ['links over the character limit', `[a]: /${'x'.repeat(5_000)}\n\n${fill('[a] ', 4_000)}`],
    ['images over the character limit', `[a]: /${'x'.repeat(5_000)}\n\n${fill('![][a] ', 4_000)}\n\n[a]: /u`],
    ['links over the limit by a later definition', `[a]: /u\n\n${fill('[a] ', 4_000)}\n\n[a]: /${'x'.repeat(5_000)}`],
  ])('says %s is shown as typed', (_name, markdown) => {
    expect(parseMarkdown(markdown)).toBeNull();
  });

  it('reads a table with a few cells left out', () => {
    expect(parseMarkdown(`|a|b|c|\n|-|-|-|\n${fill('|1|\n', 2_000)}`)).not.toBeNull();
  });

  it('leaves the cells nobody wrote out of a long table with many of them', () => {
    const tree = parseMarkdown(
      `|a|b|c|d|e|f|\n|:-:|-|-|-|-|--:|\n|1|2|3|4|5|6|7|\n${'A line right under it\n'.repeat(401)}`,
    );
    const table = tree?.children[0];
    if (table?.type !== 'table') throw new Error('not a table');
    expect(table.align).toBeNull();
    expect(table.children).toHaveLength(403);
    expect(table.children[1]?.children).toHaveLength(6);
    expect(table.children[2]?.children).toHaveLength(1);
    expect(table.children[1]?.children[5]?.data).toEqual({ hProperties: { align: 'right' } });
    expect(table.children[2]?.children[0]?.data).toEqual({ hProperties: { align: 'center' } });
    expect(treeCost(tree)).toBeLessThan(2_000);
  });

  it('says what drawing the tree costs', () => {
    expect(treeCost(parseMarkdown('a'))).toBe(4);
    expect(treeCost(parseMarkdown('|a|b|\n|-|-|\n|1|'))).toBeGreaterThan(treeCost(parseMarkdown('|a|\n|-|\n|1|')));
  });

  it('keeps no positions, so the tree is cheap to hand to the page', () => {
    const tree = parseMarkdown('# A\n\n- *b* [c](d)');
    expect(tree && nodes(tree).filter((node) => node.position)).toEqual([]);
  });

  it('keeps footnotes as they were written', () => {
    const tree = parseMarkdown('One[^1] two.\n\n[^1]: the note');
    const all = tree ? nodes(tree) : [];
    expect(all.filter((node) => node.type.startsWith('footnote'))).toEqual([]);
    expect(all.flatMap((node) => (node.type === 'text' ? [node.value] : [])).join('|')).toContain('[^1]: the note');
  });
});
