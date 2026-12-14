/**
 * The text operations of the Markdown editor (`components/markdown-editor.tsx`), without the DOM: each one
 * takes the text and the selection and returns one replacement, so the editor can apply it as a single
 * native insertion (one undo step).
 */

export type Selection = { start: number; end: number };

/** Replace `text.slice(start, end)` with `insert`, then select `selection` (offsets in the new text). */
export type Edit = { start: number; end: number; insert: string; selection: Selection };

export function applyEdit(text: string, edit: Edit) {
  return text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
}

/**
 * Wraps the selection in `marker` (`**`, `_`, `` ` ``), or unwraps it when it is wrapped already (inside
 * or just outside the selection). Whitespace at the ends of the selection stays outside the markers
 * (a double-click often selects the space after a word). With nothing selected, inserts the pair and
 * puts the caret between them.
 */
export function toggleWrap(text: string, { start, end }: Selection, marker: string): Edit {
  const m = marker.length;
  const selected = text.slice(start, end);
  const lead = selected.length - selected.trimStart().length;
  const trail = selected.length - selected.trimEnd().length;
  const from = selected.trim() ? start + lead : start;
  const to = selected.trim() ? end - trail : end;
  const inner = text.slice(from, to);

  if (inner.length >= 2 * m && inner.startsWith(marker) && inner.endsWith(marker)) {
    const unwrapped = inner.slice(m, -m);
    return { start: from, end: to, insert: unwrapped, selection: { start: from, end: from + unwrapped.length } };
  }
  if (text.slice(from - m, from) === marker && text.slice(to, to + m) === marker && from - m >= 0) {
    return { start: from - m, end: to + m, insert: inner, selection: { start: from - m, end: to - m } };
  }
  return {
    start: from,
    end: to,
    insert: `${marker}${inner}${marker}`,
    selection: { start: from + m, end: to + m },
  };
}

/** A list item or quote at the start of a line: indent, marker (`-`, `*`, `+`, `1.`, `1)`, `>`) and a task box. */
const itemPattern = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)])|(>))([ \t]+)(\[[ xX]\][ \t]+)?/;

type Item = { indent: string; marker: string; width: number; ordered?: { number: number; delimiter: string } };

function parseItem(line: string): Item | null {
  const match = itemPattern.exec(line);
  if (!match) return null;
  const [whole, indent = '', bullet, number, delimiter, quote, space = ' ', task] = match;
  if (quote) return { indent, marker: `>${space}`, width: whole.length };
  if (bullet) return { indent, marker: `${bullet}${space}${task ? '[ ] ' : ''}`, width: whole.length };
  return {
    indent,
    marker: `${Number(number) + 1}${delimiter}${space}${task ? '[ ] ' : ''}`,
    width: whole.length,
    ordered: { number: Number(number), delimiter: delimiter ?? '.' },
  };
}

function lineStart(text: string, index: number) {
  return text.lastIndexOf('\n', index - 1) + 1;
}

function lineEnd(text: string, index: number) {
  const end = text.indexOf('\n', index);
  return end === -1 ? text.length : end;
}

/**
 * `Enter` in a list item or quote: continues it on the next line (the next number, an unchecked task box).
 * `Enter` on an item with nothing after its marker ends the list instead: the marker goes and a blank line
 * separates the list from what follows. Returns `null` when `Enter` should just insert a line break (not in an item, or the caret is before
 * the marker).
 */
export function continueList(text: string, { start, end }: Selection): Edit | null {
  const from = lineStart(text, start);
  const line = text.slice(from, lineEnd(text, start));
  const item = parseItem(line);
  if (!item || start - from < item.width) return null;

  const emptyItem = line.slice(item.width).trim() === '' && end === start;
  if (emptyItem) {
    // A blank line after it, so what follows starts a new paragraph instead of continuing the last item.
    return { start: from, end: from + line.length, insert: '\n', selection: { start: from + 1, end: from + 1 } };
  }
  const insert = `\n${item.indent}${item.marker}`;
  const caret = start + insert.length;
  return { start, end, insert, selection: { start: caret, end: caret } };
}

/**
 * How far `⌘]` indents a line: under the text of the list item above it (2 for `- `, 3 for `1. `), so the
 * line nests in Markdown; 2 spaces anywhere else.
 */
function indentWidth(lines: string[], index: number) {
  const current = (lines[index] ?? '').match(/^[ \t]*/)?.[0].length ?? 0;
  for (let i = index - 1; i >= 0; i--) {
    const above = lines[i] ?? '';
    if (above.trim() === '') continue;
    const item = parseItem(above);
    if (!item) break;
    const contentColumn = item.width - (item.marker.includes('[ ]') ? 4 : 0);
    if (contentColumn > current) return contentColumn - current;
    if (item.indent.length <= current) break;
  }
  return 2;
}

/**
 * `⌘]` / `⌘[`: indents or outdents every line the selection touches, as one edit. Outdent removes one level
 * (3 spaces on a numbered item, else 2, or a tab). The selection follows its text.
 */
export function indentLines(text: string, { start, end }: Selection, direction: 1 | -1): Edit | null {
  const from = lineStart(text, start);
  // A selection ending at the start of a line doesn't take that line along.
  const to = lineEnd(text, end > start && text[end - 1] === '\n' ? end - 1 : end);
  const lines = text.slice(from, to).split('\n');
  // Up to 50 lines above give the list item a new indent nests under.
  const above = text.slice(0, from).split('\n').slice(0, -1).slice(-50);
  const context = [...above, ...lines];

  const changes = lines.map((line, index) => {
    const leading = line.match(/^[ \t]*/)?.[0] ?? '';
    if (direction === 1) {
      if (line === '' && lines.length > 1) return { added: 0, removed: 0 };
      // Measured on the text as it was, so a block of lines moves together.
      const width = indentWidth(context, above.length + index);
      return { added: width, removed: 0 };
    }
    if (leading.startsWith('\t')) return { added: 0, removed: 1 };
    const level = /^\s*\d/.test(line) ? 3 : 2;
    return { added: 0, removed: Math.min(level, leading.length - leading.trimStart().length, leading.length) };
  });
  const changed = lines.map((line, index) => {
    const { added, removed } = changes[index] ?? { added: 0, removed: 0 };
    return ' '.repeat(added) + line.slice(removed);
  });
  const insert = changed.join('\n');
  if (insert === text.slice(from, to)) return null;

  /** An offset in the old text, moved with its line; inside removed indentation it goes to the line start. */
  const map = (offset: number) => {
    let oldLine = from;
    let newLine = from;
    for (let i = 0; i < lines.length; i++) {
      const old = lines[i] ?? '';
      const { added = 0, removed = 0 } = changes[i] ?? {};
      if (offset <= oldLine + old.length || i === lines.length - 1) {
        const column = offset - oldLine;
        return newLine + added + Math.max(0, column - removed);
      }
      oldLine += old.length + 1;
      newLine += (changed[i] ?? '').length + 1;
    }
    return offset;
  };
  const newStart = map(start);
  return { start: from, end: to, insert, selection: { start: newStart, end: Math.max(newStart, map(end)) } };
}

/**
 * Backslash-escapes the characters of `special` that are not escaped yet (an odd number of backslashes before one
 * means it is). A backslash that ends the text would escape the `]` or `)` that follows it, so it is doubled.
 */
function escapeMarkdown(text: string, special: RegExp) {
  const escaped = text.replace(special, (_, slashes: string, char: string) =>
    slashes.length % 2 === 1 ? `${slashes}${char}` : `${slashes}\\${char}`,
  );
  return /(?<!\\)(?:\\\\)*\\$/.test(escaped) ? `${escaped}\\` : escaped;
}

/** Link text: a `[` or `]` inside it would open or end the link early. */
const escapeLinkText = (text: string) => escapeMarkdown(text, /(\\*)([[\]])/g);

/**
 * Link destination: a pasted URL is literal text, not Markdown, so every backslash in it is escaped too (a `\(` in
 * the URL would otherwise read as an escaped parenthesis and lose its backslash). An unescaped `(` opens a nested
 * pair that an escaped `)` does not close, so parentheses are escaped in pairs, not just the closing one; `]` goes
 * with them.
 */
const escapeLinkUrl = (url: string) => url.replace(/[\\()\]]/g, '\\$&');

const urlPattern = /^(https?:\/\/|mailto:)\S+$/i;

/**
 * Pasting a URL over selected text makes a link: `[text](url)`. `⌘K` is the command menu, so this is how
 * links are made. Returns `null` for an ordinary paste.
 */
export function linkOnPaste(text: string, { start, end }: Selection, pasted: string): Edit | null {
  const url = pasted.trim();
  const selected = text.slice(start, end);
  if (start === end || !urlPattern.test(url) || selected.includes('\n') || urlPattern.test(selected.trim())) {
    return null;
  }
  const insert = `[${escapeLinkText(selected)}](${escapeLinkUrl(url)})`;
  const caret = start + insert.length;
  return { start, end, insert, selection: { start: caret, end: caret } };
}

/**
 * Where an offset of `before` lands in `after`, when the text was replaced from outside (another tab, a
 * synced edit): offsets before the change stay, offsets after it move with their text, offsets inside it go
 * to the end of the new part.
 */
export function mapOffset(before: string, after: string, offset: number) {
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) {
    suffix++;
  }
  if (offset <= prefix) return offset;
  if (offset >= before.length - suffix) return offset + after.length - before.length;
  return after.length - suffix;
}
