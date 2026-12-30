// The pieces of Markdown syntax that the mention reader (mention.ts) needs in order to know what a `[` belongs to: raw
// HTML and autolinks, link destinations and titles, and link reference definitions. Every function reads forward from
// one place and stops early, so a whole text is read in about one pass, however hostile.

/** The first of the ascending `places` that is at or after `from`, or -1. */
function firstFrom(places: readonly number[], from: number): number {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((places[middle] as number) < from) low = middle + 1;
    else high = middle;
  }
  return places[low] ?? -1;
}

/** Where `needle` next is in a text, at or after a place. The places of each needle are looked up once. */
export function finder(text: string): (needle: string, from: number) => number {
  const places = new Map<string, number[]>();
  return (needle, from) => {
    let all = places.get(needle);
    if (!all) {
      all = [];
      for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) all.push(at);
      places.set(needle, all);
    }
    return firstFrom(all, from);
  };
}

// No white space of ASCII, no control character of it and no angle bracket after the scheme.
const uriAutolink = /<[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[!-;=?-~\u0080-\uffff]*>/y;
const emailAutolink =
  /<[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*>/y;
const tagName = /[a-zA-Z][a-zA-Z0-9-]*/y;
const attributeName = /[a-zA-Z_:][a-zA-Z0-9_.:-]*/y;
// In a line a `/` ends a value, except as its first character. At the start of a block it ends it there too.
const inlineValue = /[^ \t\n"'=<>`][^ \t\n"'=<>`/]*/y;
const blockValue = /[^ \t\n"'=<>`/]+/y;

function matchEnd(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : -1;
}

function skipSpace(text: string, at: number): number {
  let i = at;
  while (text[i] === ' ' || text[i] === '\t' || text[i] === '\n') i++;
  return i;
}

/**
 * The end of the open or closing tag at `at`, or -1. The renderer's parser reads a tag that starts a `block` a little
 * differently from one in a line: a value without quotes can't start with `/`, and another `=` may follow it.
 */
function tagEnd(text: string, at: number, find: (needle: string, from: number) => number, block: boolean): number {
  const closing = text[at + 1] === '/';
  let i = matchEnd(tagName, text, at + (closing ? 2 : 1));
  if (i === -1) return -1;
  if (closing) {
    i = skipSpace(text, i);
    return text[i] === '>' ? i + 1 : -1;
  }
  for (;;) {
    const next = skipSpace(text, i);
    if (text[next] === '>') return next + 1;
    if (text[next] === '/' && text[next + 1] === '>') return next + 2;
    const name = next > i ? matchEnd(attributeName, text, next) : -1;
    if (name === -1) return -1;
    i = valuesEnd(text, name, find, block);
    if (i === -1) return -1;
  }
}

/** Where what follows the attribute name that ends at `at` ends: its `="value"` if it has one. -1 when that is broken. */
function valuesEnd(text: string, at: number, find: (needle: string, from: number) => number, block: boolean): number {
  let i = at;
  for (;;) {
    const equals = skipSpace(text, i);
    if (text[equals] !== '=') return i;
    const value = skipSpace(text, equals + 1);
    const quote = text[value];
    if (quote === '"' || quote === "'") {
      const close = find(quote, value + 1);
      return close === -1 ? -1 : close + 1;
    }
    if (!block) return matchEnd(inlineValue, text, value);
    // Before a `/` the value is empty: only `>` may follow the `/`.
    if (quote === '/') return value;
    i = matchEnd(blockValue, text, value);
    if (i === -1) return -1;
  }
}

/**
 * The end of the autolink or inline HTML at `at` (a `<`), or -1. Either binds tighter than a link: what is inside it
 * is no link.
 */
export function angleEnd(text: string, at: number, find: (needle: string, from: number) => number): number {
  const after = (needle: string, from: number) => {
    const found = find(needle, from);
    return found === -1 ? -1 : found + needle.length;
  };
  const second = text[at + 1];
  if (second === '!') {
    if (text.startsWith('<!--', at)) return after('-->', at + 2);
    if (text.startsWith('<![CDATA[', at)) return after(']]>', at + 9);
    return /[a-zA-Z]/.test(text[at + 2] ?? '') ? after('>', at + 3) : -1;
  }
  if (second === '?') return after('?>', at + 2);
  const autolink = matchEnd(uriAutolink, text, at);
  if (autolink !== -1) return autolink;
  const email = matchEnd(emailAutolink, text, at);
  return email !== -1 ? email : tagEnd(text, at, find, false);
}

const rawTagStart = /<(?:script|pre|style|textarea)(?=[ \t>]|$)/iy;
const blockTagStart =
  /<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t>]|\/>|$)/iy;

/**
 * Whether an HTML block starts at `at` of a line. Gives what its last line holds, null when it ends at a blank line,
 * or undefined when none starts.
 */
export function htmlBlockEnd(line: string, at: number, inParagraph: boolean): RegExp | null | undefined {
  if (matchEnd(rawTagStart, line, at) !== -1) return /<\/(?:script|pre|style|textarea)>/i;
  if (line.startsWith('<!--', at)) return /-->/;
  if (line.startsWith('<?', at)) return /\?>/;
  // As the renderer's parser has it, only an even number of `]` ends it.
  if (line.startsWith('<![CDATA[', at)) return /(?<!\])(?:\]\])+>/;
  if (line[at + 1] === '!' && /[a-zA-Z]/.test(line[at + 2] ?? '')) return />/;
  if (matchEnd(blockTagStart, line, at) !== -1) return null;
  // Any other tag, alone on its line. It does not interrupt a paragraph.
  if (inParagraph) return undefined;
  const end = tagEnd(line, at, finder(line), true);
  return end !== -1 && skipSpace(line, end) === line.length ? null : undefined;
}

const punctuation = /[!-/:-@[-`{-~]/;

/** Whether a backslash escapes `char`. */
export function isEscapable(char: string | undefined): boolean {
  return char !== undefined && punctuation.test(char);
}

/** The deepest parentheses of a bare destination. */
const MAX_PARENS = 32;

/** The end of the link destination at `at`, or -1. A bare one may be empty. */
function destinationEnd(text: string, at: number): number {
  if (text[at] === '<') {
    for (let i = at + 1; i < text.length; i++) {
      const char = text[i];
      if (char === '>') return i + 1;
      if (char === '<' || char === '\n') return -1;
      if (char === '\\' && isEscapable(text[i + 1])) i++;
    }
    return -1;
  }
  let depth = 0;
  let i = at;
  for (; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) break;
    if (text[i] === '\\' && isEscapable(text[i + 1])) i++;
    else if (text[i] === '(') {
      if (++depth > MAX_PARENS) return -1;
    } else if (text[i] === ')') {
      if (depth === 0) break;
      depth--;
    }
  }
  return depth === 0 ? i : -1;
}

/** The place of the first `close` at or after `from` that no backslash escapes, or -1. */
function closerAt(text: string, from: number, close: string): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === close) return i;
    if (text[i] === '\\' && isEscapable(text[i + 1])) i++;
  }
  return -1;
}

/** The end of the title at `at`, or -1. */
function titleEnd(text: string, at: number): number {
  const open = text[at];
  if (open !== '"' && open !== "'" && open !== '(') return -1;
  const close = closerAt(text, at + 1, open === '(' ? ')' : open);
  return close === -1 ? -1 : close + 1;
}

/** Every place of `close` in a text that no backslash escapes. */
function closers(text: string, close: string): number[] {
  const places: number[] = [];
  for (let at = closerAt(text, 0, close); at !== -1; at = closerAt(text, at + 1, close)) places.push(at);
  return places;
}

/**
 * Reads what follows the destinations of the links of one text. Many starts of a title can end at the same `)`, and
 * they need not come one after another, so nothing here remembers only what was asked last: the closers of a text are
 * listed once, and the white space at a place is read once, in whatever order they are asked for.
 */
export function titleReader(text: string) {
  const listed = new Map<string, number[]>();
  const spaces = new Map<number, number>();
  return {
    /** `titleEnd` for a title after white space, where no backslash can reach its first character. */
    end(at: number): number {
      const open = text[at];
      if (open !== '"' && open !== "'" && open !== '(') return -1;
      const close = open === '(' ? ')' : open;
      let places = listed.get(close);
      if (!places) {
        places = closers(text, close);
        listed.set(close, places);
      }
      const found = firstFrom(places, at + 1);
      return found === -1 ? -1 : found + 1;
    },
    /** `skipSpace`. */
    space(at: number): number {
      let end = spaces.get(at);
      if (end === undefined) {
        end = skipSpace(text, at);
        spaces.set(at, end);
      }
      return end;
    },
  };
}

/** The end of `(destination "title")` at `at`, the part of an inline link after its `]`, or -1. */
export function inlineTargetEnd(text: string, at: number, titles: ReturnType<typeof titleReader>): number {
  if (text[at] !== '(') return -1;
  let i = skipSpace(text, at + 1);
  if (text[i] === ')') return i + 1;
  const destination = destinationEnd(text, i);
  if (destination === -1) return -1;
  i = titles.space(destination);
  if (i > destination && text[i] !== ')') {
    const title = titles.end(i);
    if (title === -1) return -1;
    i = titles.space(title);
  }
  return text[i] === ')' ? i + 1 : -1;
}

/** The longest label of a reference. */
const MAX_LABEL = 999;

/** The end of the `[label]` at `at`, or -1. It holds no bracket without a backslash; `[]` counts too. */
export function labelEnd(text: string, at: number): number {
  if (text[at] !== '[') return -1;
  for (let i = at + 1; i < text.length && i <= at + MAX_LABEL + 1; i++) {
    if (text[i] === ']') return i + 1;
    if (text[i] === '[') return -1;
    if (text[i] === '\\' && isEscapable(text[i + 1])) i++;
  }
  return -1;
}

/** The place after the end of the line at `at`, when nothing but white space is left on it, else -1. */
function lineEnd(text: string, at: number): number {
  let i = at;
  while (text[i] === ' ' || text[i] === '\t') i++;
  if (i >= text.length) return i;
  return text[i] === '\n' ? i + 1 : -1;
}

/** The link reference definition `[label]: destination "title"` at `at`, which starts a line of a paragraph. */
export function parseDefinition(text: string, at: number): { label: string; end: number } | null {
  const colon = labelEnd(text, at);
  if (colon === -1 || text[colon] !== ':') return null;
  const label = text.slice(at + 1, colon - 1);
  if (/^[ \t\n]*$/.test(label)) return null;
  const start = skipSpace(text, colon + 1);
  const destination = destinationEnd(text, start);
  if (destination <= start) return null;
  const space = skipSpace(text, destination);
  const title = space > destination ? titleEnd(text, space) : -1;
  const withTitle = title === -1 ? -1 : lineEnd(text, title);
  const end = withTitle !== -1 ? withTitle : lineEnd(text, destination);
  return end === -1 ? null : { label, end };
}
