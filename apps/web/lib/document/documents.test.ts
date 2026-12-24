import { describe, expect, it } from 'vitest';
import { descendantIds, treeOf } from './documents';

const row = (id: string, parent: string | null, title = id) =>
  ({ id, parent_id: parent, title }) as Parameters<typeof treeOf>[0][number];

describe('the document tree', () => {
  it('reads each level by title, and puts one whose parent is not here at the top', () => {
    const rows = [row('b', null), row('a', null), row('c', 'b'), row('d', 'gone', 'aa'), row('e', 'c')];
    expect(treeOf(rows).map(({ document, depth }) => [document.id, depth])).toEqual([
      ['a', 0],
      ['d', 0],
      ['b', 0],
      ['c', 1],
      ['e', 2],
    ]);
  });

  it('finds everything under a document', () => {
    const rows = [row('a', null), row('b', 'a'), row('c', 'b'), row('d', null)];
    expect([...descendantIds(rows, 'a')]).toEqual(['b', 'c']);
  });
});
