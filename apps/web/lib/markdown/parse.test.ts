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
