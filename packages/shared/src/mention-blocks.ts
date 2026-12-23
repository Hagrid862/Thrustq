// The block structure of a Markdown text, as far as `parseMentions` (mention.ts) needs it: which parts are read as
// inline content (and so can hold a link), each on its own, and the names that links by reference and footnotes can
// use. CommonMark's line by line algorithm with GFM's tables and footnotes, following the parser the web renders with
// where that one differs. Code, raw HTML, link reference definitions and footnote definitions give no inline content:
// the page shows them as text.

import { htmlBlockEnd, parseDefinition } from './mention-syntax.js';

export interface Blocks {
  /** Each paragraph, heading and table cell the page shows. */
  readonly inline: string[];
  /** The labels of the link reference definitions, normalised (`labelKey`). */
  readonly definitions: ReadonlySet<string>;
  /** The labels of the footnote definitions, normalised. */
  readonly footnotes: ReadonlySet<string>;
}

/**
 * How many containers are inside each other. The page shows a text nested this deep as it was typed, and without a
 * limit every line of a hostile text could look through all of them.
 */
const MAX_CONTAINERS = 300;

/** A block that holds blocks, and whether it holds anything yet. A list item's later lines are indented by `width`. */
type Container = { empty: boolean } & ({ kind: 'quote' } | { kind: 'item'; width: number } | { kind: 'footnote' });

type Leaf =
  /** `indented` says whether the last line is indented too far to be the header of a table. */
  | { kind: 'paragraph'; lines: string[]; indented: boolean }
  | { kind: 'fence'; char: string; length: number }
  /** Indented code. A line after it counts as interrupting it, unless an empty container came before. */
  | { kind: 'code'; interruptible: boolean }
  /** `end` is what the last line of the block holds, or null for a block that ends at a blank line. */
  | { kind: 'html'; end: RegExp | null }
  | { kind: 'table'; columns: number };

/** A place in a line, counted in characters and in columns (a tab reaches the next multiple of four). */
class Cursor {
  /** The first character from `pos` that is not a space or a tab, and its column. */
  next = -1;
  private nextColumn = 0;

  readonly line: string;
  pos: number;
  column: number;

  constructor(line: string, pos = 0, column = 0) {
    this.line = line;
    this.pos = pos;
    this.column = column;
    this.find();
  }

  private find(): void {
    if (this.next >= this.pos) return;
    let i = this.pos;
    let column = this.column;
    for (; ; i++) {
      if (this.line[i] === ' ') column++;
      else if (this.line[i] === '\t') column += 4 - (column % 4);
      else break;
    }
    this.next = i;
    this.nextColumn = column;
  }

  /** The columns of white space before the next character. */
  get indent(): number {
    return this.nextColumn - this.column;
  }

  get blank(): boolean {
    return this.next >= this.line.length;
  }

  /** Moves past `columns` columns, stopping inside a tab that is wider than what is left. */
  advance(columns: number): void {
    let left = columns;
    while (left > 0 && this.pos < this.line.length) {
      const width = this.line[this.pos] === '\t' ? 4 - (this.column % 4) : 1;
      if (width > left) {
        this.column += left;
        break;
      }
      this.column += width;
      this.pos++;
      left -= width;
    }
    this.find();
  }

  /** Moves past the white space and `characters` characters after it. */
  skip(characters: number): void {
    this.column = this.nextColumn + characters;
    this.pos = this.next + characters;
    this.find();
  }

  /** The match of a sticky pattern at the next character. */
  match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.next;
    return pattern.exec(this.line);
  }
}

const atxHeading = /#{1,6}(?=[ \t]|$)/y;
/** A marker of a collapsible section (`+++ Title`, `+++`): a block of one line, as a heading is. */
const sectionMarker = /\+\+\+(?=[ \t]|$)/y;
// The lookaheads keep the run whole: no shorter run is tried, so a line is read once, whatever follows the run.
const fenceOpen = /(`{3,}(?!`)|~{3,}(?!~))/y;
const fenceClose = /(`{3,}(?!`)|~{3,}(?!~))[ \t]*$/y;
const setextUnderline = /(?:=+|-+)[ \t]*$/y;
const listMarker = /(?:[-+*]|(\d{1,9})[.)])(?=[ \t]|$)/y;
const footnoteStart = /\[\^((?:\\.|[^\\[\] \t]){1,999})\]:/y;
const delimiterCell = /^[ \t]*:?-+:?[ \t]*$/;

/** Without the spaces and tabs around it. Other white space is text to Markdown. */
function trimmed(text: string): string {
  let from = 0;
  let to = text.length;
  while (text[from] === ' ' || text[from] === '\t') from++;
  while (to > from && (text[to - 1] === ' ' || text[to - 1] === '\t')) to--;
  return text.slice(from, to);
}

/** How a label is compared: white space collapsed, case folded. */
export function labelKey(label: string): string {
  return label
    .replace(/[ \t\n]+/g, ' ')
    .replace(/^ | $/g, '')
    .toLowerCase()
    .toUpperCase();
}

/**
 * -1 when the line from `from` on is a thematic break. Else the place before which no later start on this line can be
 * one, so a line of many list markers is not read again for each.
 */
function thematicBreakFails(line: string, from: number): number {
  const char = line[from];
  if (char !== '*' && char !== '-' && char !== '_') return from;
  let count = 0;
  let i = from;
  for (; i < line.length; i++) {
    if (line[i] === char) count++;
    else if (line[i] !== ' ' && line[i] !== '\t') break;
  }
  return i === line.length && count >= 3 ? -1 : i;
}

/** The cells of a table row: split at each `|` with no backslash before it, without the outer ones. */
function cellsOf(row: string): string[] {
  const cells: string[] = [];
  let start = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\') i++;
    else if (row[i] === '|') {
      cells.push(row.slice(start, i));
      start = i + 1;
    }
  }
  cells.push(row.slice(start));
  if (cells.length > 1 && trimmed(cells[0] as string) === '') cells.shift();
  if (cells.length > 1 && trimmed(cells.at(-1) as string) === '') cells.pop();
  return cells;
}

/** The number of columns when `row` is the delimiter row of a table (`|---|:-:|`), else 0. */
function delimiterColumns(row: string): number {
  if (!/[|:]/.test(row)) return 0;
  const cells = cellsOf(trimmed(row));
  return cells.every((cell) => delimiterCell.test(cell)) ? cells.length : 0;
}

export function readBlocks(markdown: string): Blocks {
  const inline: string[] = [];
  const definitions = new Set<string>();
  const footnotes = new Set<string>();
  const containers: Container[] = [];
  let leaf: Leaf | null = null;
  /** How many of the containers are footnote definitions, whose content the page shows as it was typed. */
  let hidden = 0;
  /** Whether the last container that was closed held nothing, and nothing has followed it. */
  let afterEmpty = false;
  /** Whether the line above was blank. */
  let afterBlank = false;

  const show = (text: string) => {
    if (hidden === 0) inline.push(text);
  };

  /** Takes the link reference definitions at the start of a paragraph out of its lines. */
  const takeDefinitions = (lines: string[]): string => {
    const text = lines.join('\n');
    let from = 0;
    while (text[from] === '[') {
      const definition = parseDefinition(text, from);
      if (!definition) break;
      definitions.add(labelKey(definition.label));
      from = definition.end;
    }
    return text.slice(from);
  };

  const endLeaf = () => {
    if (leaf?.kind === 'paragraph') {
      const text = takeDefinitions(leaf.lines);
      if (text) show(text);
    }
    leaf = null;
  };

  /** Ends the block in progress and the containers past the first `count`. */
  const closeTo = (count: number) => {
    endLeaf();
    if (containers.length > count) afterEmpty = containers.at(-1)?.empty === true;
    while (containers.length > count) {
      if (containers.pop()?.kind === 'footnote') hidden--;
    }
  };

  /** Something is in the innermost container now. */
  const fill = () => {
    const innermost = containers.at(-1);
    if (innermost) innermost.empty = false;
    afterEmpty = false;
  };

  const push = (count: number, container: Container) => {
    closeTo(count);
    fill();
    containers.push(container);
  };

  const tableRow = (row: string, columns: number) => {
    // Cells past the header's are not shown.
    for (const cell of cellsOf(row).slice(0, columns)) show(trimmed(cell));
  };

  // A byte order mark is no part of the text. The parser reads NUL as the replacement character.
  const text = markdown.replace(/^\uFEFF/, '').replaceAll('\0', '\uFFFD');

  for (const line of text.split(/\r\n|\r|\n/)) {
    const cursor = new Cursor(line);
    // A blank line after another changes nothing: a text of them is not read against every open container.
    if (cursor.blank && afterBlank) continue;
    afterBlank = cursor.blank;

    // 1. Which of the open containers this line continues.
    let matched = 0;
    for (const container of containers) {
      if (container.kind === 'quote') {
        if (cursor.indent > 3 || line[cursor.next] !== '>') break;
        cursor.skip(1);
        if (line[cursor.pos] === ' ' || line[cursor.pos] === '\t') cursor.advance(1);
      } else if (container.kind === 'item') {
        if (cursor.blank) {
          if (container.empty) break;
          cursor.skip(0);
        } else if (cursor.indent >= container.width) cursor.advance(container.width);
        else break;
      } else if (cursor.blank) cursor.skip(0);
      else if (cursor.indent >= 4) cursor.advance(4);
      else break;
      matched++;
    }
    const all = matched === containers.length;

    // 2. The content of a code or HTML block.
    const open = leaf as Leaf | null;
    if (all && open?.kind === 'fence') {
      const close = cursor.indent < 4 ? cursor.match(fenceClose) : null;
      if (close?.[1]?.startsWith(open.char) && close[1].length >= open.length) leaf = null;
      continue;
    }
    if (all && open?.kind === 'html') {
      if (open.end === null) {
        if (!cursor.blank) continue;
      } else {
        if (open.end.test(line.slice(cursor.pos))) leaf = null;
        continue;
      }
    }
    if (all && open?.kind === 'code' && (cursor.blank || cursor.indent >= 4)) continue;
    // The renderer's parser takes a line after a paragraph, or after indented code, as interrupting it even inside the
    // containers the line itself starts: no empty list item, and no numbered one that starts past 1.
    const afterText = all && (open?.kind === 'paragraph' || (open?.kind === 'code' && open.interruptible));
    if (open && open.kind !== 'paragraph' && (!all || open.kind !== 'table')) leaf = null;

    // 3. The blocks that start on this line.
    let noBreakBefore = 0;
    let opened = false;
    let done = false;
    while (!cursor.blank) {
      const paragraph = (leaf as Leaf | null)?.kind === 'paragraph';
      // The paragraph in progress is in the innermost container this line continues.
      const interrupts = paragraph && matched === containers.length;
      if (cursor.indent >= 4) {
        if (paragraph) break;
        closeTo(matched);
        leaf = { kind: 'code', interruptible: !afterEmpty };
        done = true;
        break;
      }
      const at = cursor.next;
      const char = line[at];
      if (char === '>' && containers.length < MAX_CONTAINERS) {
        push(matched, { kind: 'quote', empty: true });
        cursor.skip(1);
        if (line[cursor.pos] === ' ' || line[cursor.pos] === '\t') cursor.advance(1);
        matched++;
        opened = true;
        continue;
      }
      const atx = cursor.match(atxHeading) ?? cursor.match(sectionMarker);
      if (atx) {
        closeTo(matched);
        show(trimmed(line.slice(at + atx[0].length)));
        done = true;
        break;
      }
      const fence = cursor.match(fenceOpen)?.[1];
      // An info string after a backtick fence can't hold a backtick: then it is a code span, not a fence.
      if (fence && !(fence.startsWith('`') && line.includes('`', at + fence.length))) {
        closeTo(matched);
        leaf = { kind: 'fence', char: fence.charAt(0), length: fence.length };
        done = true;
        break;
      }
      if (char === '<') {
        let end = htmlBlockEnd(line, at, paragraph);
        if (end !== undefined) {
          closeTo(matched);
        } else if (paragraph && !interrupts) {
          // Any other tag on a lazy line starts a block inside the containers of the paragraph, which stay open.
          end = htmlBlockEnd(line, at, false);
          if (end !== undefined) endLeaf();
        }
        if (end !== undefined) {
          if (!end?.test(line.slice(at))) leaf = { kind: 'html', end };
          done = true;
          break;
        }
      }
      if (interrupts && cursor.match(setextUnderline)) {
        const heading = takeDefinitions((leaf as Extract<Leaf, { kind: 'paragraph' }>).lines);
        leaf = null;
        if (heading) {
          show(heading);
          done = true;
          break;
        }
        // Nothing but definitions above it: the line is read as if they had ended.
        continue;
      }
      if (at >= noBreakBefore) {
        noBreakBefore = thematicBreakFails(line, at);
        if (noBreakBefore === -1) {
          closeTo(matched);
          done = true;
          break;
        }
      }
      const marker = containers.length < MAX_CONTAINERS ? cursor.match(listMarker) : null;
      if (marker) {
        const rest = new Cursor(line, at, cursor.column + cursor.indent);
        rest.skip(marker[0].length);
        const empty = rest.blank;
        // A paragraph is interrupted only by an item with text, and by a numbered one only when it starts at 1.
        if (!(afterText && (empty || (marker[1] !== undefined && marker[1] !== '1')))) {
          const offset = cursor.indent;
          const spaces = empty || rest.indent > 4 ? 1 : rest.indent;
          cursor.skip(marker[0].length);
          cursor.advance(spaces);
          push(matched, { kind: 'item', width: offset + marker[0].length + spaces, empty: true });
          matched++;
          opened = true;
          continue;
        }
      }
      const footnote = containers.length < MAX_CONTAINERS ? cursor.match(footnoteStart) : null;
      if (footnote?.[1]) {
        push(matched, { kind: 'footnote', empty: true });
        footnotes.add(labelKey(footnote[1]));
        cursor.skip(footnote[0].length);
        // All the white space after the colon belongs to the marker: none of it makes code.
        cursor.skip(0);
        hidden++;
        matched++;
        opened = true;
        continue;
      }
      break;
    }
    if (done || !cursor.blank) fill();
    if (done) continue;

    // 4. What is left of the line: text.
    const current = leaf as Leaf | null;
    if (cursor.blank) {
      closeTo(matched);
      continue;
    }
    const content = line.slice(cursor.next);
    if (current?.kind === 'paragraph') {
      // A line that continues fewer containers still continues the paragraph (a lazy line).
      const columns = matched === containers.length && !opened ? delimiterColumns(content) : 0;
      const header = columns > 0 && cursor.indent < 4 && !current.indented ? current.lines.at(-1) : undefined;
      // A lone `|` holds no cell.
      if (header !== undefined && trimmed(header) !== '|' && cellsOf(header).length === columns) {
        current.lines.pop();
        endLeaf();
        tableRow(header, columns);
        leaf = { kind: 'table', columns };
      } else {
        current.lines.push(content);
        current.indented = cursor.indent >= 4;
      }
    } else if (current?.kind === 'table' && matched === containers.length && !opened) {
      tableRow(content, current.columns);
    } else {
      closeTo(matched);
      leaf = { kind: 'paragraph', lines: [content], indented: false };
    }
  }
  closeTo(0);
  return { inline, definitions, footnotes };
}
