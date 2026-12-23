// The blocks of the formatting toolbar and the `/` menu of the Markdown editor (#698), without the DOM: each takes the
// text and a selection and returns one edit, so it is one step to undo.

import type { Edit, Selection } from '../markdown-editing';

export type LineFormat = 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'numbered' | 'task' | 'quote';
export type BlockInsert = 'code' | 'divider' | 'table' | 'section';

/** The mark a line starts with: heading, quote, list item with or without a box. */
const blockMark = /^([ \t]*)(?:#{1,6}[ \t]+|>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

const markOf: Record<LineFormat, (index: number) => string> = {
  heading1: () => '# ',
  heading2: () => '## ',
  heading3: () => '### ',
  bullet: () => '- ',
  numbered: (index) => `${index + 1}. `,
  task: () => '- [ ] ',
  quote: () => '> ',
};

const isFormat: Record<LineFormat, RegExp> = {
  heading1: /^[ \t]*# /,
  heading2: /^[ \t]*## /,
  heading3: /^[ \t]*### /,
  bullet: /^[ \t]*[-*+] (?!\[[ xX]\] )/,
  numbered: /^[ \t]*\d{1,9}[.)] (?!\[[ xX]\] )/,
  task: /^[ \t]*(?:[-*+]|\d{1,9}[.)]) \[[ xX]\] /,
  quote: /^[ \t]*> ?/,
};

/** The whole lines the selection touches. One that ends at the start of a line doesn't take that line along. */
function linesOf(text: string, { start, end }: Selection) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const found = text.indexOf('\n', last);
  return { from, to: found === -1 ? text.length : found };
}

/**
 * Makes every line of the selection a heading, list item or quote, in place of the mark it had, or takes the mark away
 * when they all have it already. Indentation stays, so a nested item stays nested.
 */
export function toggleLines(text: string, selection: Selection, format: LineFormat): Edit {
  const { from, to } = linesOf(text, selection);
  const lines = text.slice(from, to).split('\n');
  const filled = lines.filter((line) => line.trim() !== '');
  const remove = filled.length > 0 && filled.every((line) => isFormat[format].test(line));
  let index = 0;
  const changed = lines.map((line) => {
    // Empty lines between items stay empty.
    if (line.trim() === '' && lines.length > 1) return line;
    // A quote goes around what the line is already, lists and headings too.
    if (format === 'quote') return remove ? line.replace(isFormat.quote, '') : `> ${line}`;
    const [mark = '', indent = ''] = blockMark.exec(line) ?? [];
    return `${indent}${remove ? '' : markOf[format](index++)}${line.slice(mark.length)}`;
  });
  const insert = changed.join('\n');
  const caret = from + insert.length;
  const collapsed = selection.start === selection.end;
  // A caret stays with its text; a selection becomes the lines.
  const at = Math.max(from, selection.start + insert.length - (to - from));
  return {
    start: from,
    end: to,
    insert,
    selection: collapsed ? { start: Math.min(at, caret), end: Math.min(at, caret) } : { start: from, end: caret },
  };
}

const blocks: Record<BlockInsert, { text: string; select: [number, number] }> = {
  code: { text: '```\n\n```', select: [4, 4] },
  divider: { text: '---\n', select: [4, 4] },
  table: { text: '| Column | Column |\n| --- | --- |\n|  |  |', select: [2, 8] },
  section: { text: '+++ Title\n\n+++', select: [4, 9] },
};

/**
 * Puts a block where the selection is, on lines of its own, with a blank line before it so it isn't read as part of
 * what stands above. A code block or a section takes the selected text in.
 */
export function insertBlock(text: string, selection: Selection, kind: BlockInsert): Edit {
  const wraps = (kind === 'code' || kind === 'section') && selection.start !== selection.end;
  const { from, to } = wraps
    ? linesOf(text, selection)
    : linesOf(text, { start: selection.start, end: selection.start });
  const line = text.slice(from, to);
  const block = blocks[kind];
  let body = block.text;
  let [start, end] = block.select;
  if (wraps) {
    const inner = text.slice(from, to);
    body = kind === 'code' ? `\`\`\`\n${inner}\n\`\`\`` : `+++ Title\n${inner}\n+++`;
  }
  const kept = wraps ? '' : line.trimEnd();
  const above = kept === '' ? text.slice(0, from) : `${text.slice(0, from)}${kept}\n`;
  const gap = above === '' || above.endsWith('\n\n') ? '' : '\n';
  const lead = kept === '' ? gap : `${kept}\n${gap}`;
  // What follows is not part of it: a line right after a table would become a row.
  const tail = /^\n[^\n]/.test(text.slice(to, to + 2)) ? '\n' : '';
  const insert = `${lead}${body}${tail}`;
  start += from + lead.length;
  end += from + lead.length;
  // A divider at the end has its own new line to stand the caret on.
  return { start: from, end: to, insert, selection: { start, end } };
}

/** `[selection](url)` with `url` selected, ready for the address to be typed or pasted over it. */
export function insertLink(text: string, { start, end }: Selection): Edit {
  // The lookbehind: a run of backslashes is read from its start only, so this stays linear.
  const label = text
    .slice(start, end)
    .replace(/(?<!\\)(\\*)([[\]])/g, (all, slashes: string, char: string) =>
      slashes.length % 2 === 1 ? all : `${slashes}\\${char}`,
    );
  const insert = `[${label}](url)`;
  const at = start + label.length + 3;
  return { start, end, insert, selection: { start: at, end: at + 3 } };
}

export type CommandId = LineFormat | BlockInsert | 'mention' | 'issue' | 'emoji';

export type EditorCommand = { id: CommandId; label: string; hint: string; words: string };

/** The `/` menu, in the order it lists them. `words` is what else finds one. */
export const editorCommands: readonly EditorCommand[] = [
  { id: 'heading1', label: 'Heading 1', hint: '#', words: 'h1 title' },
  { id: 'heading2', label: 'Heading 2', hint: '##', words: 'h2 subtitle' },
  { id: 'heading3', label: 'Heading 3', hint: '###', words: 'h3' },
  { id: 'bullet', label: 'Bulleted list', hint: '-', words: 'unordered ul' },
  { id: 'numbered', label: 'Numbered list', hint: '1.', words: 'ordered ol' },
  { id: 'task', label: 'Task list', hint: '[ ]', words: 'checklist todo checkbox' },
  { id: 'quote', label: 'Quote', hint: '>', words: 'blockquote' },
  { id: 'code', label: 'Code block', hint: '```', words: 'snippet fence pre' },
  { id: 'divider', label: 'Divider', hint: '---', words: 'horizontal rule line separator' },
  { id: 'table', label: 'Table', hint: '| |', words: 'grid' },
  { id: 'section', label: 'Collapsible section', hint: '+++', words: 'details toggle fold' },
  { id: 'mention', label: 'Mention a person', hint: '@', words: 'at user' },
  { id: 'issue', label: 'Link an issue', hint: '#', words: 'reference' },
  { id: 'emoji', label: 'Emoji', hint: ':', words: 'smiley' },
];

/** The commands a query finds: every word of it starts a word of the command's name or of what else finds it. */
export function matchCommands(commands: readonly EditorCommand[], query: string): EditorCommand[] {
  const wanted = query.toLowerCase().split(' ').filter(Boolean);
  return commands.filter((command) => {
    const have = `${command.label} ${command.words}`.toLowerCase().split(' ');
    return wanted.every((word) => have.some((other) => other.startsWith(word)));
  });
}

const blockKinds = new Set<string>(Object.keys(blocks));

/**
 * What picking a command does to the text: `/query`, from `from` to the caret `to`, goes, and the command takes its
 * place. One edit.
 */
export function commandEdit(text: string, from: number, to: number, id: CommandId): Edit {
  const without = text.slice(0, from) + text.slice(to);
  const at = { start: from, end: from };
  let edit: Edit;
  if (id === 'mention' || id === 'issue' || id === 'emoji') {
    const char = id === 'mention' ? '@' : id === 'issue' ? '#' : ':';
    edit = { start: from, end: from, insert: char, selection: { start: from + 1, end: from + 1 } };
  } else if (blockKinds.has(id)) edit = insertBlock(without, at, id as BlockInsert);
  else edit = toggleLines(without, at, id as LineFormat);
  // The edit was made on the text without the query: its end is that much further in the text as it is.
  return { ...edit, end: edit.end + (to - from) };
}
