// Where the box of a task list item is in its text, and how it is checked and unchecked (#698). The offset is of the
// character between the brackets, so a toggle changes that one character and nothing else.

/** From the start of a list item: its marker, then the box. A lazy line may bring the quote's `>` in between. */
const box = /(?:[-*+]|\d{1,9}[.)])[ \t\r\n>]*\[([ \t\r\nxX])\]/y;

/** The offset of the box's character in `source`, for a task item that starts at `start`, or `null`. */
export function taskBoxAt(source: string, start: number): number | null {
  // The parser counts from after a byte order mark.
  box.lastIndex = start + (source.charCodeAt(0) === 0xfeff ? 1 : 0);
  return box.exec(source) ? box.lastIndex - 2 : null;
}

/** The text with the box at `offset` checked or unchecked, or `null` when there is no box there. */
export function setTask(source: string, offset: number, checked: boolean): string | null {
  if (source[offset - 1] !== '[' || source[offset + 1] !== ']' || !/^[ \t\r\nxX]$/.test(source[offset] ?? '')) {
    return null;
  }
  return `${source.slice(0, offset)}${checked ? 'x' : ' '}${source.slice(offset + 1)}`;
}
