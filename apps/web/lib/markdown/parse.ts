import type { Root, RootContent } from 'mdast';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { groupSections, remarkCollapsible } from './collapsible';
import { remarkGfmParse } from './gfm';
import { taskBoxAt } from './tasks';

// Stored Markdown as a tree, for the renderer (`components/markdown.tsx`). No DOM: it runs on the page for a short text
// and in `parse.worker.ts` for a long one (`trees.ts`).

/** Elements inside elements. Nobody writes this deep, and a tree much deeper runs React out of stack. */
const MAX_DEPTH = 300;
/** What the page still builds from the tree: elements, and the characters of their text, links and titles. */
const MAX_NODES = 60_000;
const MAX_CHARS = 500_000;
/**
 * Cells nobody wrote that tables are padded with: a short line can make a whole row of them. Past this, a text with at
 * least as many characters keeps its tables, without those cells; a shorter one is shown as typed.
 */
const MAX_PADDED_CELLS = 2_000;
/** Items of one list: turning it into elements looks through the whole list again for each item. */
const MAX_LIST_ITEMS = 10_000;

/** CommonMark, GFM and collapsible sections: what the page shows. */
export const parser = unified().use(remarkParse).use(remarkGfmParse).use(remarkCollapsible).freeze();

/**
 * The tree of the text, or null for one that is shown as it was typed: nested too deep, or too large for the page to
 * build. The tree holds no positions, so it is cheap to hand from the worker to the page.
 */
export function parseMarkdown(markdown: string): Root | null {
  try {
    const tree = parser.parse(markdown);
    return prepare(tree, markdown) ? tree : null;
  } catch (error) {
    // The parser runs out of stack before `prepare` can count the levels.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * GFM footnotes are not supported (the native apps don't render them, and their fixed ids would clash between comments
 * on one page). This is the text the person wrote, `[^1]` and `[^1]: …`, in place of one.
 */
function footnoteAsWritten(node: RootContent, source: string): RootContent {
  if (node.type !== 'footnoteReference' && node.type !== 'footnoteDefinition') return node;
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  const fallback = `[^${node.label ?? node.identifier}]${node.type === 'footnoteDefinition' ? ':' : ''}`;
  const value = start === undefined || end === undefined ? fallback : source.slice(start, end);
  const text = { type: 'text' as const, value };
  return node.type === 'footnoteReference' ? text : { type: 'paragraph', children: [text] };
}

type AnyNode = {
  type: string;
  position?: { start: { offset?: number } };
  checked?: boolean | null;
  identifier?: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  align?: unknown[] | null;
  data?: unknown;
  children?: AnyNode[];
};

const length = (node: AnyNode) =>
  (node.value?.length ?? 0) + (node.url?.length ?? 0) + (node.title?.length ?? 0) + (node.alt?.length ?? 0);

/**
 * Rows with the cells that were written and no more. Without `align` on the table nothing pads them, so each cell
 * carries its own.
 */
function leaveOutPadding(table: AnyNode) {
  const align = table.align ?? [];
  for (const row of table.children ?? []) {
    // Cells past the header's are not drawn either way.
    row.children?.splice(align.length);
    row.children?.forEach((cell, i) => {
      if (align[i]) cell.data = { hProperties: { align: align[i] } };
    });
  }
  table.align = null;
}

/** What the page does to draw the tree, roughly: an element, or fifty characters of text and addresses, is one. */
export const treeCost = (tree: Root | null): number => (tree?.data as { cost?: number } | undefined)?.cost ?? 0;

/**
 * Makes the tree ready for the page, in place, and says whether it is within the limits. The cost of drawing it goes
 * into the tree's `data`.
 */
function prepare(tree: Root, source: string): boolean {
  let nodes = 0;
  let chars = 0;
  let padded = 0;
  /**
   * A link by reference gets the address and title of its definition, each time it is used. Counted with the longest
   * definition of its name, whichever of them the renderer takes.
   */
  const definitions = new Map<string, number>();
  const references: string[] = [];
  const paddedTables: AnyNode[] = [];
  const open: [AnyNode, number][] = [[tree, 0]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [node, depth] = next;
    if (depth > MAX_DEPTH) return false;
    // A task's box is found in the text, so it can be checked there (`tasks.ts`).
    const start = node.position?.start.offset;
    if (node.type === 'listItem' && typeof node.checked === 'boolean' && start !== undefined) {
      const at = taskBoxAt(source, start);
      if (at !== null) node.data = { hProperties: { dataTask: at } };
    }
    delete node.position;
    nodes++;
    chars += length(node);
    if (node.type === 'definition') {
      const name = (node.identifier ?? '').toUpperCase();
      definitions.set(name, Math.max(length(node), definitions.get(name) ?? 0));
    } else if (node.type === 'linkReference' || node.type === 'imageReference') {
      references.push((node.identifier ?? '').toUpperCase());
    } else if (node.type === 'table') {
      // Every row gets as many cells as the header, written or not.
      const columns = node.align?.length ?? 0;
      const before = padded;
      for (const row of node.children ?? []) padded += Math.max(0, columns - (row.children?.length ?? 0));
      if (padded > before) paddedTables.push(node);
    }
    // Sections are made before their depth is counted.
    if (node.children) node.children = groupSections(node.children);
    const { children } = node;
    if (
      nodes + padded > MAX_NODES ||
      padded > Math.max(MAX_PADDED_CELLS, source.length) ||
      (node.type === 'list' && (children?.length ?? 0) > MAX_LIST_ITEMS)
    )
      return false;
    for (let i = 0; children && i < children.length; i++) {
      children[i] = footnoteAsWritten(children[i] as RootContent, source) as AnyNode;
      open.push([children[i] as AnyNode, depth + 1]);
    }
  }
  for (const identifier of references) chars += definitions.get(identifier) ?? 0;
  if (padded > MAX_PADDED_CELLS) {
    paddedTables.forEach(leaveOutPadding);
    padded = 0;
  }
  tree.data = { cost: nodes + padded + Math.ceil(chars / 50) } as Root['data'];
  return chars <= MAX_CHARS;
}
