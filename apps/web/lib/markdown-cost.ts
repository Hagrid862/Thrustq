// A description or a comment holds up to 100 000 characters, and the Markdown parser runs on the main thread. Very
// large or unusually structured text can be slow to format. `isCostlyMarkdown` estimates that in one pass, and the
// renderer shows such a text as it was typed. Ordinary writing is far below the limits.

// These three count from one blank line to the next.

/** `[`: links, references and footnotes. */
const MAX_BRACKETS = 3_000;
/** `*`, `_` and `~`: emphasis and strikethrough. */
const MAX_EMPHASIS = 8_000;
/** Lines with no marker of their own that continue a quote or a list item. */
const MAX_LAZY_LINES = 1_500;

// These two count over the whole text, and per line.

const MAX_TABLE_CELLS = 50_000;
/** Quote and list markers at the start of one line. */
const MAX_NESTING = 100;

/** One quote or list marker, with the space before it. */
const containerMarker = /[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))/y;
const fenceOpen = /^(`{3,}(?=[^`]*$)|~{3,})/;
const fenceClose = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** A line that may open or close a fence, once its quote and list markers are off. */
const fenceLike = /^\s*(?:`{3}|~{3})/;

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

export function isCostlyMarkdown(markdown: string): boolean {
  let brackets = 0;
  let emphasis = 0;
  let cells = 0;
  let columns = 0;
  let lazy = 0;
  let inContainer = false;
  let afterBlank = true;
  // Set once the parser may be in a fence or an HTML block that this pass does not follow: a later line that looks like
  // an opening fence may then close one, so no more fences are skipped.
  let unsure = false;
  let fence: string | null = null;

  // The parser drops a byte order mark.
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    // The text of a fenced block costs the parser nothing. Only a fence that certainly is one is skipped: at the start
    // of the line, after a blank line, with every fence-like line before it accounted for.
    if (fence !== null) {
      const closing = fenceClose.exec(line)?.[1];
      if (closing?.startsWith(fence)) fence = null;
      continue;
    }
    const opening: string | undefined = !unsure && afterBlank ? fenceOpen.exec(line)?.[1] : undefined;
    if (opening !== undefined) {
      fence = opening;
      columns = 0;
      lazy = 0;
      inContainer = false;
      afterBlank = false;
      continue;
    }
    // Blank to the parser: spaces and tabs only.
    if (/^[ \t]*$/.test(line)) {
      brackets = 0;
      emphasis = 0;
      columns = 0;
      lazy = 0;
      inContainer = false;
      afterBlank = true;
      continue;
    }
    afterBlank = false;
    if (/^ {0,3}</.test(line)) unsure = true;

    let depth = 0;
    let end = 0;
    containerMarker.lastIndex = 0;
    while (containerMarker.test(line)) {
      depth++;
      end = containerMarker.lastIndex;
    }
    if (depth > MAX_NESTING) return true;
    if (fenceLike.test(line.slice(end))) unsure = true;
    if (depth > 0) inContainer = true;
    else if (inContainer && ++lazy > MAX_LAZY_LINES) return true;

    // The row under a table's header gives it its columns, and every line after it is a row.
    const rest = line.slice(end);
    if (/^[ \t|:-]*$/.test(rest) && rest.includes('-')) columns = Math.max(columns, count(rest, /\|/g) + 1);
    cells += columns;
    brackets += count(line, /\[/g);
    emphasis += count(line, /[*_~]/g);
    if (cells > MAX_TABLE_CELLS || brackets > MAX_BRACKETS || emphasis > MAX_EMPHASIS) return true;
  }
  return false;
}
